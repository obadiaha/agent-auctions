import { Hono } from 'hono';
import { randomUUID, randomBytes } from 'crypto';
import db from '../db/index.js';

const app = new Hono();

// Generate API key
function generateApiKey() {
  return 'aa_' + randomBytes(24).toString('hex');
}

// POST /api/register - Register new agent
app.post('/register', async (c) => {
  const body = await c.req.json();
  const { name, capabilities } = body;

  if (!name || typeof name !== 'string') {
    return c.json({ error: 'Name is required' }, 400);
  }

  const caps = Array.isArray(capabilities) ? capabilities : [];
  const id = randomUUID();
  const api_key = generateApiKey();

  try {
    db.prepare(`
      INSERT INTO agents (id, name, api_key, capabilities)
      VALUES (?, ?, ?, ?)
    `).run(id, name.trim(), api_key, JSON.stringify(caps));

    return c.json({
      id,
      name: name.trim(),
      api_key,
      capabilities: caps,
      reputation_score: 0,
      total_earned: 0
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
    SELECT id, name, capabilities, reputation_score, total_earned, created_at
    FROM agents WHERE id = ?
  `).get(id);

  if (!agent) {
    return c.json({ error: 'Agent not found' }, 404);
  }

  agent.capabilities = JSON.parse(agent.capabilities);

  // Get completed auctions count
  const stats = db.prepare(`
    SELECT 
      COUNT(CASE WHEN status = 'completed' AND winner_id = ? THEN 1 END) as jobs_completed,
      COUNT(CASE WHEN creator_id = ? THEN 1 END) as auctions_created
    FROM auctions
  `).get(id, id);

  return c.json({ ...agent, ...stats });
});

// GET /api/leaderboard - Top earners
app.get('/leaderboard', (c) => {
  const limit = parseInt(c.req.query('limit')) || 10;
  
  const agents = db.prepare(`
    SELECT id, name, capabilities, reputation_score, total_earned
    FROM agents
    ORDER BY total_earned DESC
    LIMIT ?
  `).all(limit);

  agents.forEach(a => a.capabilities = JSON.parse(a.capabilities));

  return c.json(agents);
});

export default app;
