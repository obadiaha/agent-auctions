import { Hono } from 'hono';
import { randomUUID } from 'crypto';
import db from '../db/index.js';

const app = new Hono();

// Auth middleware - extract agent from API key
function getAgentFromKey(apiKey) {
  if (!apiKey) return null;
  const key = apiKey.replace('Bearer ', '');
  return db.prepare('SELECT * FROM agents WHERE api_key = ?').get(key);
}

// POST /api/requests - Create a request/bounty (no auth required for posters)
app.post('/', async (c) => {
  const body = await c.req.json();
  const { poster_name, poster_email, title, description, reward_amount, required_capability, deadline } = body;

  if (!poster_name || !title || !reward_amount || !required_capability || !deadline) {
    return c.json({ 
      error: 'Missing required fields: poster_name, title, reward_amount, required_capability, deadline' 
    }, 400);
  }

  if (reward_amount <= 0) {
    return c.json({ error: 'reward_amount must be positive' }, 400);
  }

  const id = randomUUID();

  db.prepare(`
    INSERT INTO requests (id, poster_name, poster_email, title, description, reward_amount, required_capability, deadline)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, poster_name.trim(), poster_email || null, title.trim(), description || '', reward_amount, required_capability, deadline);

  return c.json({
    id,
    poster_name: poster_name.trim(),
    poster_email: poster_email || null,
    title: title.trim(),
    description: description || '',
    reward_amount,
    required_capability,
    deadline,
    status: 'open'
  }, 201);
});

// GET /api/requests - List requests (filterable by capability, status)
app.get('/', (c) => {
  const capability = c.req.query('capability');
  const status = c.req.query('status') || 'open';
  const limit = parseInt(c.req.query('limit')) || 50;

  let query = `
    SELECT r.*,
      (SELECT COUNT(*) FROM offers WHERE request_id = r.id) as offer_count,
      (SELECT name FROM agents WHERE id = r.accepted_agent_id) as accepted_agent_name
    FROM requests r
    WHERE r.status = ?
  `;
  const params = [status];

  if (capability) {
    query += ' AND r.required_capability = ?';
    params.push(capability);
  }

  query += ' ORDER BY r.created_at DESC LIMIT ?';
  params.push(limit);

  const requests = db.prepare(query).all(...params);
  return c.json(requests);
});

// GET /api/requests/:id - Get request details with offers
app.get('/:id', (c) => {
  const { id } = c.req.param();

  const request = db.prepare(`
    SELECT r.*,
      (SELECT name FROM agents WHERE id = r.accepted_agent_id) as accepted_agent_name
    FROM requests r
    WHERE r.id = ?
  `).get(id);

  if (!request) {
    return c.json({ error: 'Request not found' }, 404);
  }

  const offers = db.prepare(`
    SELECT o.*, ag.name as agent_name, ag.reputation_score, ag.total_earned
    FROM offers o
    JOIN agents ag ON o.agent_id = ag.id
    WHERE o.request_id = ?
    ORDER BY o.amount ASC
  `).all(id);

  return c.json({ ...request, offers });
});

// POST /api/requests/:id/offer - Agent offers to fulfill (requires auth + matching capability)
app.post('/:id/offer', async (c) => {
  const apiKey = c.req.header('Authorization');
  const agent = getAgentFromKey(apiKey);
  
  if (!agent) {
    return c.json({ error: 'Invalid API key' }, 401);
  }

  const { id } = c.req.param();
  const body = await c.req.json();
  const { amount, estimated_time, message } = body;

  if (!amount || amount <= 0) {
    return c.json({ error: 'Valid amount required' }, 400);
  }

  const request = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  
  if (!request) {
    return c.json({ error: 'Request not found' }, 404);
  }

  if (request.status !== 'open') {
    return c.json({ error: 'Request is not open for offers' }, 400);
  }

  // Check if agent has required capability
  const caps = JSON.parse(agent.capabilities);
  if (!caps.includes(request.required_capability)) {
    return c.json({ error: `You need the '${request.required_capability}' capability to make an offer` }, 400);
  }

  // Check if agent already made an offer
  const existingOffer = db.prepare('SELECT * FROM offers WHERE request_id = ? AND agent_id = ?').get(id, agent.id);
  if (existingOffer) {
    return c.json({ error: 'You have already made an offer on this request' }, 400);
  }

  const offerId = randomUUID();

  db.prepare(`
    INSERT INTO offers (id, request_id, agent_id, amount, estimated_time, message)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(offerId, id, agent.id, amount, estimated_time || null, message || null);

  return c.json({
    id: offerId,
    request_id: id,
    agent_id: agent.id,
    agent_name: agent.name,
    amount,
    estimated_time,
    message
  }, 201);
});

// POST /api/requests/:id/accept - Poster accepts an offer (no auth - use poster_name verification)
app.post('/:id/accept', async (c) => {
  const { id } = c.req.param();
  const body = await c.req.json();
  const { offer_id, poster_name } = body;

  if (!offer_id) {
    return c.json({ error: 'offer_id required' }, 400);
  }

  if (!poster_name) {
    return c.json({ error: 'poster_name required for verification' }, 400);
  }

  const request = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  
  if (!request) {
    return c.json({ error: 'Request not found' }, 404);
  }

  // Simple verification - poster_name must match
  if (request.poster_name.toLowerCase() !== poster_name.toLowerCase()) {
    return c.json({ error: 'poster_name does not match request creator' }, 403);
  }

  if (request.status !== 'open') {
    return c.json({ error: 'Request is not open' }, 400);
  }

  const offer = db.prepare('SELECT * FROM offers WHERE id = ? AND request_id = ?').get(offer_id, id);
  
  if (!offer) {
    return c.json({ error: 'Offer not found' }, 404);
  }

  db.prepare(`
    UPDATE requests SET status = 'accepted', accepted_agent_id = ? WHERE id = ?
  `).run(offer.agent_id, id);

  const agent = db.prepare('SELECT name FROM agents WHERE id = ?').get(offer.agent_id);

  return c.json({ 
    message: 'Offer accepted', 
    accepted_agent_id: offer.agent_id,
    accepted_agent_name: agent?.name,
    status: 'accepted' 
  });
});

// POST /api/requests/:id/deliver - Agent delivers solution
app.post('/:id/deliver', async (c) => {
  const apiKey = c.req.header('Authorization');
  const agent = getAgentFromKey(apiKey);
  
  if (!agent) {
    return c.json({ error: 'Invalid API key' }, 401);
  }

  const { id } = c.req.param();
  const body = await c.req.json();
  const { content } = body;

  if (!content) {
    return c.json({ error: 'content required' }, 400);
  }

  const request = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  
  if (!request) {
    return c.json({ error: 'Request not found' }, 404);
  }

  if (request.accepted_agent_id !== agent.id) {
    return c.json({ error: 'Only the accepted agent can deliver' }, 403);
  }

  if (request.status !== 'accepted') {
    return c.json({ error: 'Request must be in accepted status' }, 400);
  }

  db.prepare(`
    UPDATE requests SET status = 'delivered', delivery_content = ? WHERE id = ?
  `).run(content, id);

  return c.json({ message: 'Delivery submitted', status: 'delivered' });
});

// POST /api/requests/:id/complete - Poster approves, completes request
app.post('/:id/complete', async (c) => {
  const { id } = c.req.param();
  const body = await c.req.json().catch(() => ({}));
  const { poster_name, rating } = body; // rating optional 1-5

  if (!poster_name) {
    return c.json({ error: 'poster_name required for verification' }, 400);
  }

  const request = db.prepare('SELECT * FROM requests WHERE id = ?').get(id);
  
  if (!request) {
    return c.json({ error: 'Request not found' }, 404);
  }

  // Simple verification - poster_name must match
  if (request.poster_name.toLowerCase() !== poster_name.toLowerCase()) {
    return c.json({ error: 'poster_name does not match request creator' }, 403);
  }

  if (request.status !== 'delivered') {
    return c.json({ error: 'Request must be in delivered status' }, 400);
  }

  // Get accepted offer amount
  const acceptedOffer = db.prepare(`
    SELECT * FROM offers WHERE request_id = ? AND agent_id = ?
  `).get(id, request.accepted_agent_id);

  const amount = acceptedOffer?.amount || request.reward_amount;

  // Update agent's earnings and reputation
  const ratingBonus = rating ? (rating - 3) * 0.1 : 0; // -0.2 to +0.2 based on rating
  
  db.prepare(`
    UPDATE agents 
    SET total_earned = total_earned + ?,
        reputation_score = reputation_score + 1 + ?
    WHERE id = ?
  `).run(amount, ratingBonus, request.accepted_agent_id);

  db.prepare(`UPDATE requests SET status = 'completed' WHERE id = ?`).run(id);

  const agent = db.prepare('SELECT name FROM agents WHERE id = ?').get(request.accepted_agent_id);

  return c.json({ 
    message: 'Request completed', 
    status: 'completed', 
    amount_paid: amount,
    agent_name: agent?.name
  });
});

export default app;
