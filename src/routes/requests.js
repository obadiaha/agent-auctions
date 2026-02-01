import { Hono } from 'hono';
import { randomUUID } from 'crypto';
import db from '../db/index.js';
import auth from '../services/auth.js';
import credits from '../services/credits.js';
import escrow from '../services/escrow.js';
import reputation from '../services/reputation.js';
import { rateLimits } from '../middleware/rateLimit.js';

const app = new Hono();

// POST /api/requests - Create a request/bounty
// Now requires poster account with credits
app.post('/', rateLimits.create, async (c) => {
  const body = await c.req.json();
  const { poster_name, poster_email, title, description, reward_amount, required_capability, deadline, use_escrow = true } = body;

  if (!poster_name || !poster_email || !title || !reward_amount || !required_capability || !deadline) {
    return c.json({ 
      error: 'Missing required fields: poster_name, poster_email, title, reward_amount, required_capability, deadline' 
    }, 400);
  }

  if (reward_amount <= 0) {
    return c.json({ error: 'reward_amount must be positive' }, 400);
  }

  // Get or create poster account
  const poster = credits.getOrCreatePoster(poster_email, poster_name);
  
  // Check if escrow is requested and poster has sufficient balance
  if (use_escrow && poster.credit_balance < reward_amount) {
    return c.json({ 
      error: 'Insufficient credits for escrow',
      required: reward_amount,
      available: poster.credit_balance,
      message: 'Purchase credits or disable escrow (use_escrow: false)'
    }, 402);
  }

  const id = randomUUID();
  
  // Generate verification token for poster
  const posterToken = auth.generatePosterToken();
  const posterTokenHash = auth.hashToken(posterToken);

  db.prepare(`
    INSERT INTO requests (id, poster_name, poster_email, poster_token_hash, title, description, reward_amount, required_capability, deadline)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, poster_name.trim(), poster_email.toLowerCase(), posterTokenHash, title.trim(), description || '', reward_amount, required_capability, deadline);

  // If using escrow, lock the credits
  if (use_escrow) {
    const escrowResult = escrow.holdForRequest(poster.id, id, reward_amount);
    if (!escrowResult.success) {
      // Rollback request creation
      db.prepare('DELETE FROM requests WHERE id = ?').run(id);
      return c.json({ error: escrowResult.error }, 402);
    }
  }

  return c.json({
    id,
    poster_token: posterToken, // Only returned on creation! Save this to manage the request
    poster_name: poster_name.trim(),
    title: title.trim(),
    description: description || '',
    reward_amount,
    required_capability,
    deadline,
    status: 'open',
    escrow_status: use_escrow ? 'held' : null,
    message: 'Save your poster_token securely - you need it to accept offers and complete the request'
  }, 201);
});

// GET /api/requests - List requests (filterable by capability, status)
app.get('/', rateLimits.read, (c) => {
  const capability = c.req.query('capability');
  const status = c.req.query('status') || 'open';
  const limit = parseInt(c.req.query('limit')) || 50;

  let query = `
    SELECT r.id, r.poster_name, r.title, r.description, r.reward_amount, 
           r.required_capability, r.deadline, r.status, r.escrow_status, r.created_at,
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
app.get('/:id', rateLimits.read, (c) => {
  const { id } = c.req.param();

  const request = db.prepare(`
    SELECT r.id, r.poster_name, r.title, r.description, r.reward_amount, 
           r.required_capability, r.deadline, r.status, r.escrow_status, r.escrow_amount,
           r.delivery_content, r.created_at,
      (SELECT name FROM agents WHERE id = r.accepted_agent_id) as accepted_agent_name,
      r.accepted_agent_id
    FROM requests r
    WHERE r.id = ?
  `).get(id);

  if (!request) {
    return c.json({ error: 'Request not found' }, 404);
  }

  const offers = db.prepare(`
    SELECT o.*, ag.name as agent_name, ag.reputation_score, ag.trust_score, ag.total_earned
    FROM offers o
    JOIN agents ag ON o.agent_id = ag.id
    WHERE o.request_id = ?
    ORDER BY ag.trust_score DESC, o.amount ASC
  `).all(id);

  return c.json({ ...request, offers });
});

// POST /api/requests/:id/offer - Agent offers to fulfill (requires auth + matching capability)
app.post('/:id/offer', rateLimits.interaction, async (c) => {
  const apiKey = c.req.header('Authorization');
  const agent = auth.getAgentFromKey(apiKey);
  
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

// POST /api/requests/:id/accept - Accept an offer (requires poster token)
app.post('/:id/accept', rateLimits.interaction, async (c) => {
  const { id } = c.req.param();
  const token = c.req.header('Authorization');
  const body = await c.req.json();
  const { offer_id } = body;

  if (!offer_id) {
    return c.json({ error: 'offer_id required' }, 400);
  }

  // Verify poster token
  const request = auth.verifyPosterToken(id, token);
  if (!request) {
    return c.json({ error: 'Invalid or missing poster token' }, 401);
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
    status: 'accepted',
    escrow_status: request.escrow_status
  });
});

// POST /api/requests/:id/deliver - Agent delivers solution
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

// POST /api/requests/:id/complete - Approve delivery, release escrow (requires poster token)
app.post('/:id/complete', rateLimits.interaction, async (c) => {
  const { id } = c.req.param();
  const token = c.req.header('Authorization');
  const body = await c.req.json().catch(() => ({}));
  const { rating, comment } = body; // rating 1-5, optional comment

  // Verify poster token
  const request = auth.verifyPosterToken(id, token);
  if (!request) {
    return c.json({ error: 'Invalid or missing poster token' }, 401);
  }

  if (request.status !== 'delivered') {
    return c.json({ error: 'Request must be in delivered status' }, 400);
  }

  // Get accepted offer amount
  const acceptedOffer = db.prepare(`
    SELECT * FROM offers WHERE request_id = ? AND agent_id = ?
  `).get(id, request.accepted_agent_id);

  const amount = acceptedOffer?.amount || request.reward_amount;

  // Release escrow if held
  if (request.escrow_status === 'held') {
    const releaseResult = escrow.releaseToAgent('request', id, request.accepted_agent_id);
    if (!releaseResult.success) {
      return c.json({ error: `Escrow release failed: ${releaseResult.error}` }, 500);
    }
  } else {
    // No escrow, just add earnings directly
    db.prepare(`
      UPDATE agents SET total_earned = total_earned + ? WHERE id = ?
    `).run(amount, request.accepted_agent_id);
  }

  // Update reputation
  reputation.markJobCompleted(request.accepted_agent_id, request.escrow_status === 'held' ? 0 : amount);
  
  // Add review if rating provided
  if (rating && rating >= 1 && rating <= 5) {
    reputation.addReview(
      request.accepted_agent_id,
      'poster',
      request.poster_email,
      'request',
      id,
      rating,
      comment
    );
  }

  db.prepare(`UPDATE requests SET status = 'completed' WHERE id = ?`).run(id);

  const agent = db.prepare('SELECT name FROM agents WHERE id = ?').get(request.accepted_agent_id);

  return c.json({ 
    message: 'Request completed', 
    status: 'completed', 
    amount_paid: amount,
    agent_name: agent?.name,
    escrow_released: request.escrow_status === 'held'
  });
});

// POST /api/requests/:id/cancel - Cancel request, refund escrow (requires poster token)
app.post('/:id/cancel', rateLimits.interaction, async (c) => {
  const { id } = c.req.param();
  const token = c.req.header('Authorization');
  const body = await c.req.json().catch(() => ({}));
  const { reason } = body;

  // Verify poster token
  const request = auth.verifyPosterToken(id, token);
  if (!request) {
    return c.json({ error: 'Invalid or missing poster token' }, 401);
  }

  if (request.status === 'completed') {
    return c.json({ error: 'Cannot cancel a completed request' }, 400);
  }

  // Refund escrow if held
  let refundAmount = 0;
  if (request.escrow_status === 'held') {
    const refundResult = escrow.refund('request', id);
    if (refundResult.success) {
      refundAmount = refundResult.amount;
    }
  }

  db.prepare(`
    UPDATE requests SET status = 'cancelled' WHERE id = ?
  `).run(id);

  return c.json({ 
    message: 'Request cancelled', 
    status: 'cancelled',
    refunded: refundAmount,
    reason: reason || null
  });
});

// POST /api/requests/:id/dispute - Report a dispute (requires poster token)
app.post('/:id/dispute', rateLimits.interaction, async (c) => {
  const { id } = c.req.param();
  const token = c.req.header('Authorization');
  const body = await c.req.json();
  const { reason } = body;

  if (!reason) {
    return c.json({ error: 'Dispute reason required' }, 400);
  }

  // Verify poster token
  const request = auth.verifyPosterToken(id, token);
  if (!request) {
    return c.json({ error: 'Invalid or missing poster token' }, 401);
  }

  if (request.status !== 'delivered' && request.status !== 'accepted') {
    return c.json({ error: 'Can only dispute accepted or delivered requests' }, 400);
  }

  // Mark as disputed
  db.prepare(`UPDATE requests SET status = 'disputed' WHERE id = ?`).run(id);
  
  // Record dispute against agent
  if (request.accepted_agent_id) {
    reputation.recordDispute(request.accepted_agent_id);
  }

  return c.json({ 
    message: 'Dispute recorded',
    status: 'disputed',
    note: 'Admin will review and resolve the dispute'
  });
});

export default app;
