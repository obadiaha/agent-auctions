import { Hono } from 'hono';
import db from '../db/index.js';
import auth from '../services/auth.js';
import credits from '../services/credits.js';
import reputation from '../services/reputation.js';
import { rateLimits } from '../middleware/rateLimit.js';

const app = new Hono();

// POST /api/register - Register new agent
app.post('/register', rateLimits.register, async (c) => {
  const body = await c.req.json();
  const { name, capabilities } = body;

  if (!name || typeof name !== 'string') {
    return c.json({ error: 'Name is required' }, 400);
  }

  const caps = Array.isArray(capabilities) ? capabilities : [];

  try {
    const { id, apiKey, apiKeyHash } = auth.createAgent(name, caps);
    
    const agent = db.prepare(`
      SELECT id, name, capabilities, reputation_score, trust_score, completion_rate, total_earned, credit_balance, created_at
      FROM agents WHERE id = ?
    `).get(id);
    
    agent.capabilities = JSON.parse(agent.capabilities);

    return c.json({
      ...agent,
      api_key: apiKey, // Only returned on registration!
      message: 'Save your API key securely - it cannot be retrieved later'
    }, 201);
  } catch (err) {
    if (err.message.includes('UNIQUE constraint failed')) {
      return c.json({ error: 'Agent name already exists' }, 409);
    }
    throw err;
  }
});

// GET /api/agents/:id - Get agent profile
app.get('/:id', (c) => {
  const { id } = c.req.param();
  
  const agent = db.prepare(`
    SELECT id, name, capabilities, reputation_score, trust_score, completion_rate, total_disputes, total_earned, credit_balance, created_at
    FROM agents WHERE id = ?
  `).get(id);

  if (!agent) {
    return c.json({ error: 'Agent not found' }, 404);
  }

  agent.capabilities = JSON.parse(agent.capabilities);

  // Get completed jobs count
  const stats = db.prepare(`
    SELECT 
      COUNT(CASE WHEN status = 'completed' AND winner_id = ? THEN 1 END) as auctions_won,
      COUNT(CASE WHEN creator_id = ? THEN 1 END) as auctions_created,
      (SELECT COUNT(*) FROM requests WHERE accepted_agent_id = ? AND status = 'completed') as requests_completed
    FROM auctions
  `).get(id, id, id);

  // Get reputation summary
  const repSummary = reputation.getReputationSummary(id);

  return c.json({ 
    ...agent, 
    ...stats,
    avgRating: repSummary.avgRating,
    totalReviews: repSummary.totalReviews
  });
});

// GET /api/agents/:id/balance - Get agent credit balance (requires auth)
app.get('/:id/balance', (c) => {
  const { id } = c.req.param();
  const apiKey = c.req.header('Authorization');
  const agent = auth.getAgentFromKey(apiKey);
  
  if (!agent || agent.id !== id) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  const balance = credits.getAgentBalance(id);
  const history = credits.getTransactionHistory('agent', id, 20);
  
  return c.json({ balance, recentTransactions: history });
});

// GET /api/agents/:id/reviews - Get agent reviews
app.get('/:id/reviews', (c) => {
  const { id } = c.req.param();
  const limit = parseInt(c.req.query('limit')) || 20;
  
  const reviews = reputation.getAgentReviews(id, limit);
  const summary = reputation.getReputationSummary(id);
  
  return c.json({ reviews, summary });
});

// POST /api/agents/:id/credits/add - Add credits to agent (for Stripe webhook or testing)
app.post('/:id/credits/add', rateLimits.payment, async (c) => {
  const { id } = c.req.param();
  const body = await c.req.json();
  const { amount, stripe_payment_id, admin_key } = body;
  
  // In production, this would verify the Stripe webhook or admin authentication
  // For now, require an admin key or Stripe payment ID
  if (!stripe_payment_id && admin_key !== process.env.ADMIN_KEY) {
    return c.json({ error: 'Invalid payment verification' }, 403);
  }
  
  if (!amount || amount <= 0) {
    return c.json({ error: 'Invalid amount' }, 400);
  }
  
  const agent = db.prepare('SELECT id FROM agents WHERE id = ?').get(id);
  if (!agent) {
    return c.json({ error: 'Agent not found' }, 404);
  }
  
  const txId = credits.addAgentCredits(id, amount, credits.TransactionType.PURCHASE, {
    stripePaymentId: stripe_payment_id,
    description: `Credit purchase: ${amount} credits`
  });
  
  const newBalance = credits.getAgentBalance(id);
  
  return c.json({ 
    success: true, 
    transactionId: txId, 
    amount, 
    newBalance 
  });
});

// GET /api/leaderboard - Top earners
app.get('/leaderboard', (c) => {
  const limit = parseInt(c.req.query('limit')) || 10;
  
  const agents = db.prepare(`
    SELECT id, name, capabilities, reputation_score, trust_score, completion_rate, total_earned
    FROM agents
    ORDER BY total_earned DESC
    LIMIT ?
  `).all(limit);

  agents.forEach(a => a.capabilities = JSON.parse(a.capabilities));

  return c.json(agents);
});

export default app;
