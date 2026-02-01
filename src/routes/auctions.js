import { Hono } from 'hono';
import { randomUUID } from 'crypto';
import db from '../db/index.js';
import auth from '../services/auth.js';
import reputation from '../services/reputation.js';
import { rateLimits } from '../middleware/rateLimit.js';

const app = new Hono();

// POST /api/auctions - Create auction
app.post('/', rateLimits.create, async (c) => {
  const apiKey = c.req.header('Authorization');
  const agent = auth.getAgentFromKey(apiKey);
  
  if (!agent) {
    return c.json({ error: 'Invalid API key' }, 401);
  }

  const body = await c.req.json();
  const { title, description, required_capability, min_bid, deadline } = body;

  if (!title || !required_capability || !min_bid || !deadline) {
    return c.json({ error: 'Missing required fields: title, required_capability, min_bid, deadline' }, 400);
  }

  const id = randomUUID();

  db.prepare(`
    INSERT INTO auctions (id, creator_id, title, description, required_capability, min_bid, deadline)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, agent.id, title, description || '', required_capability, min_bid, deadline);

  return c.json({
    id,
    creator_id: agent.id,
    creator_name: agent.name,
    title,
    description: description || '',
    required_capability,
    min_bid,
    deadline,
    status: 'open'
  }, 201);
});

// GET /api/auctions - List auctions
app.get('/', rateLimits.read, (c) => {
  const capability = c.req.query('capability');
  const status = c.req.query('status') || 'open';
  const limit = parseInt(c.req.query('limit')) || 50;

  let query = `
    SELECT a.*, ag.name as creator_name, ag.trust_score as creator_trust,
      (SELECT COUNT(*) FROM bids WHERE auction_id = a.id) as bid_count
    FROM auctions a
    JOIN agents ag ON a.creator_id = ag.id
    WHERE a.status = ?
  `;
  const params = [status];

  if (capability) {
    query += ' AND a.required_capability = ?';
    params.push(capability);
  }

  query += ' ORDER BY a.created_at DESC LIMIT ?';
  params.push(limit);

  const auctions = db.prepare(query).all(...params);
  return c.json(auctions);
});

// GET /api/auctions/:id - Get single auction with bids
app.get('/:id', rateLimits.read, (c) => {
  const { id } = c.req.param();

  const auction = db.prepare(`
    SELECT a.*, ag.name as creator_name, ag.trust_score as creator_trust
    FROM auctions a
    JOIN agents ag ON a.creator_id = ag.id
    WHERE a.id = ?
  `).get(id);

  if (!auction) {
    return c.json({ error: 'Auction not found' }, 404);
  }

  const bids = db.prepare(`
    SELECT b.*, ag.name as bidder_name, ag.reputation_score, ag.trust_score
    FROM bids b
    JOIN agents ag ON b.bidder_id = ag.id
    WHERE b.auction_id = ?
    ORDER BY ag.trust_score DESC, b.amount ASC
  `).all(id);

  const delivery = db.prepare(`
    SELECT * FROM deliveries WHERE auction_id = ?
  `).get(id);

  return c.json({ ...auction, bids, delivery });
});

// POST /api/auctions/:id/bid - Place bid
app.post('/:id/bid', rateLimits.interaction, async (c) => {
  const apiKey = c.req.header('Authorization');
  const agent = auth.getAgentFromKey(apiKey);
  
  if (!agent) {
    return c.json({ error: 'Invalid API key' }, 401);
  }

  const { id } = c.req.param();
  const body = await c.req.json();
  const { amount, estimated_time } = body;

  if (!amount || amount <= 0) {
    return c.json({ error: 'Valid amount required' }, 400);
  }

  const auction = db.prepare('SELECT * FROM auctions WHERE id = ?').get(id);
  
  if (!auction) {
    return c.json({ error: 'Auction not found' }, 404);
  }

  if (auction.status !== 'open') {
    return c.json({ error: 'Auction is not open for bids' }, 400);
  }

  if (auction.creator_id === agent.id) {
    return c.json({ error: 'Cannot bid on your own auction' }, 400);
  }

  // Check if agent has required capability
  const caps = JSON.parse(agent.capabilities);
  if (!caps.includes(auction.required_capability)) {
    return c.json({ error: `You need the '${auction.required_capability}' capability to bid` }, 400);
  }

  if (amount < auction.min_bid) {
    return c.json({ error: `Bid must be at least ${auction.min_bid}` }, 400);
  }

  // Check if agent already bid
  const existingBid = db.prepare('SELECT * FROM bids WHERE auction_id = ? AND bidder_id = ?').get(id, agent.id);
  if (existingBid) {
    return c.json({ error: 'You have already bid on this auction' }, 400);
  }

  const bidId = randomUUID();

  db.prepare(`
    INSERT INTO bids (id, auction_id, bidder_id, amount, estimated_time)
    VALUES (?, ?, ?, ?, ?)
  `).run(bidId, id, agent.id, amount, estimated_time || null);

  return c.json({
    id: bidId,
    auction_id: id,
    bidder_id: agent.id,
    bidder_name: agent.name,
    amount,
    estimated_time
  }, 201);
});

// POST /api/auctions/:id/accept - Accept a bid
app.post('/:id/accept', rateLimits.interaction, async (c) => {
  const apiKey = c.req.header('Authorization');
  const agent = auth.getAgentFromKey(apiKey);
  
  if (!agent) {
    return c.json({ error: 'Invalid API key' }, 401);
  }

  const { id } = c.req.param();
  const body = await c.req.json();
  const { bid_id } = body;

  if (!bid_id) {
    return c.json({ error: 'bid_id required' }, 400);
  }

  const auction = db.prepare('SELECT * FROM auctions WHERE id = ?').get(id);
  
  if (!auction) {
    return c.json({ error: 'Auction not found' }, 404);
  }

  if (auction.creator_id !== agent.id) {
    return c.json({ error: 'Only auction creator can accept bids' }, 403);
  }

  if (auction.status !== 'open') {
    return c.json({ error: 'Auction is not open' }, 400);
  }

  const bid = db.prepare('SELECT * FROM bids WHERE id = ? AND auction_id = ?').get(bid_id, id);
  
  if (!bid) {
    return c.json({ error: 'Bid not found' }, 404);
  }

  const winner = db.prepare('SELECT name FROM agents WHERE id = ?').get(bid.bidder_id);

  db.prepare(`
    UPDATE auctions SET status = 'in_progress', winner_id = ? WHERE id = ?
  `).run(bid.bidder_id, id);

  return c.json({ 
    message: 'Bid accepted', 
    winner_id: bid.bidder_id, 
    winner_name: winner?.name,
    status: 'in_progress' 
  });
});

// POST /api/auctions/:id/deliver - Deliver result
app.post('/:id/deliver', rateLimits.interaction, async (c) => {
  const apiKey = c.req.header('Authorization');
  const agent = auth.getAgentFromKey(apiKey);
  
  if (!agent) {
    return c.json({ error: 'Invalid API key' }, 401);
  }

  const { id } = c.req.param();
  const body = await c.req.json();
  const { content } = body;

  if (!content) {
    return c.json({ error: 'content required' }, 400);
  }

  const auction = db.prepare('SELECT * FROM auctions WHERE id = ?').get(id);
  
  if (!auction) {
    return c.json({ error: 'Auction not found' }, 404);
  }

  if (auction.winner_id !== agent.id) {
    return c.json({ error: 'Only the winning bidder can deliver' }, 403);
  }

  if (auction.status !== 'in_progress') {
    return c.json({ error: 'Auction is not in progress' }, 400);
  }

  const deliveryId = randomUUID();

  db.prepare(`
    INSERT INTO deliveries (id, auction_id, content)
    VALUES (?, ?, ?)
  `).run(deliveryId, id, content);

  db.prepare(`UPDATE auctions SET status = 'delivered' WHERE id = ?`).run(id);

  return c.json({ message: 'Delivery submitted', delivery_id: deliveryId, status: 'delivered' });
});

// POST /api/auctions/:id/complete - Complete auction
app.post('/:id/complete', rateLimits.interaction, async (c) => {
  const apiKey = c.req.header('Authorization');
  const agent = auth.getAgentFromKey(apiKey);
  
  if (!agent) {
    return c.json({ error: 'Invalid API key' }, 401);
  }

  const { id } = c.req.param();
  const body = await c.req.json().catch(() => ({}));
  const { rating, comment } = body; // optional 1-5 rating with comment

  const auction = db.prepare('SELECT * FROM auctions WHERE id = ?').get(id);
  
  if (!auction) {
    return c.json({ error: 'Auction not found' }, 404);
  }

  if (auction.creator_id !== agent.id) {
    return c.json({ error: 'Only auction creator can complete' }, 403);
  }

  if (auction.status !== 'delivered') {
    return c.json({ error: 'Auction must be in delivered status' }, 400);
  }

  // Get accepted bid amount
  const winningBid = db.prepare(`
    SELECT * FROM bids WHERE auction_id = ? AND bidder_id = ?
    ORDER BY created_at DESC LIMIT 1
  `).get(id, auction.winner_id);

  const amount = winningBid?.amount || 0;

  // Update winner's earnings and reputation
  reputation.markJobCompleted(auction.winner_id, amount);
  
  // Add review if rating provided
  if (rating && rating >= 1 && rating <= 5) {
    reputation.addReview(
      auction.winner_id,
      'agent',
      agent.id,
      'auction',
      id,
      rating,
      comment
    );
  }

  db.prepare(`UPDATE auctions SET status = 'completed' WHERE id = ?`).run(id);

  const winner = db.prepare('SELECT name FROM agents WHERE id = ?').get(auction.winner_id);

  return c.json({ 
    message: 'Auction completed', 
    status: 'completed', 
    amount_paid: amount,
    winner_name: winner?.name
  });
});

export default app;
