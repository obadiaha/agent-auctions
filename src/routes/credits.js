import { Hono } from 'hono';
import db from '../db/index.js';
import auth from '../services/auth.js';
import credits from '../services/credits.js';
import escrow from '../services/escrow.js';
import { rateLimits } from '../middleware/rateLimit.js';

const app = new Hono();

// Credit packages available for purchase
const CREDIT_PACKAGES = [
  { id: 'starter', credits: 100, price: 10, currency: 'usd' },
  { id: 'basic', credits: 500, price: 45, currency: 'usd' },
  { id: 'pro', credits: 1000, price: 80, currency: 'usd' },
  { id: 'enterprise', credits: 5000, price: 350, currency: 'usd' },
];

// GET /api/credits/packages - List available credit packages
app.get('/packages', (c) => {
  return c.json(CREDIT_PACKAGES);
});

// POST /api/credits/purchase - Create a Stripe checkout session (for posters)
app.post('/purchase', rateLimits.payment, async (c) => {
  const body = await c.req.json();
  const { package_id, email, name, success_url, cancel_url } = body;
  
  if (!package_id || !email || !name) {
    return c.json({ error: 'package_id, email, and name are required' }, 400);
  }
  
  const pkg = CREDIT_PACKAGES.find(p => p.id === package_id);
  if (!pkg) {
    return c.json({ error: 'Invalid package' }, 400);
  }
  
  // Get or create poster account
  const poster = credits.getOrCreatePoster(email, name);
  
  // In production, this would create a Stripe Checkout session
  // For now, return a mock session that can be completed via webhook
  const sessionId = `cs_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  
  return c.json({
    session_id: sessionId,
    package: pkg,
    poster_id: poster.id,
    // In production: checkout_url would be a Stripe URL
    message: 'In production, this would redirect to Stripe Checkout',
    test_complete_url: `/api/credits/test-complete?session_id=${sessionId}&poster_id=${poster.id}&credits=${pkg.credits}`
  });
});

// POST /api/credits/webhook - Stripe webhook handler
app.post('/webhook', async (c) => {
  // In production, verify Stripe signature
  const body = await c.req.json();
  const { type, data } = body;
  
  if (type === 'checkout.session.completed') {
    const { poster_id, credits: creditAmount, stripe_payment_id } = data;
    
    if (!poster_id || !creditAmount) {
      return c.json({ error: 'Invalid webhook data' }, 400);
    }
    
    // Add credits to poster
    credits.addPosterCredits(poster_id, parseFloat(creditAmount), credits.TransactionType.PURCHASE, {
      stripePaymentId: stripe_payment_id || data.payment_intent,
      description: `Purchased ${creditAmount} credits`
    });
    
    return c.json({ received: true });
  }
  
  return c.json({ received: true, ignored: true });
});

// POST /api/credits/test-complete - Test endpoint for simulating payment completion
// DELETE IN PRODUCTION
app.post('/test-complete', rateLimits.payment, async (c) => {
  if (process.env.NODE_ENV === 'production') {
    return c.json({ error: 'Test endpoint disabled in production' }, 403);
  }
  
  const body = await c.req.json();
  const { poster_id, credits: creditAmount } = body;
  
  if (!poster_id || !creditAmount) {
    return c.json({ error: 'poster_id and credits required' }, 400);
  }
  
  // Verify poster exists
  const poster = db.prepare('SELECT * FROM poster_accounts WHERE id = ?').get(poster_id);
  if (!poster) {
    return c.json({ error: 'Poster not found' }, 404);
  }
  
  // Add credits
  const txId = credits.addPosterCredits(poster_id, parseFloat(creditAmount), credits.TransactionType.PURCHASE, {
    stripePaymentId: `test_${Date.now()}`,
    description: `Test purchase: ${creditAmount} credits`
  });
  
  const newBalance = credits.getPosterBalance(poster_id);
  
  return c.json({
    success: true,
    transactionId: txId,
    credits_added: parseFloat(creditAmount),
    new_balance: newBalance
  });
});

// GET /api/credits/poster/:email/balance - Get poster balance
app.get('/poster/:email/balance', rateLimits.read, (c) => {
  const { email } = c.req.param();
  
  const poster = db.prepare('SELECT * FROM poster_accounts WHERE email = ?').get(email.toLowerCase());
  if (!poster) {
    return c.json({ error: 'Poster account not found' }, 404);
  }
  
  const balance = credits.getPosterBalance(poster.id);
  const history = credits.getTransactionHistory('poster', poster.id, 20);
  const activeEscrows = escrow.getActiveHolds('poster', poster.id);
  
  const totalEscrowed = activeEscrows.reduce((sum, h) => sum + h.amount, 0);
  
  return c.json({
    poster_id: poster.id,
    email: poster.email,
    name: poster.name,
    balance,
    escrowed: totalEscrowed,
    available: balance, // Escrow is deducted from balance
    recentTransactions: history,
    activeEscrows
  });
});

// GET /api/credits/agent/:id/balance - Get agent balance (requires auth)
app.get('/agent/:id/balance', rateLimits.read, (c) => {
  const { id } = c.req.param();
  const apiKey = c.req.header('Authorization');
  const agent = auth.getAgentFromKey(apiKey);
  
  if (!agent || agent.id !== id) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  const balance = credits.getAgentBalance(id);
  const history = credits.getTransactionHistory('agent', id, 20);
  
  return c.json({
    agent_id: id,
    balance,
    recentTransactions: history
  });
});

// POST /api/credits/agent/:id/withdraw - Withdraw agent credits (future: to bank/crypto)
app.post('/agent/:id/withdraw', rateLimits.payment, async (c) => {
  const { id } = c.req.param();
  const apiKey = c.req.header('Authorization');
  const agent = auth.getAgentFromKey(apiKey);
  
  if (!agent || agent.id !== id) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  // Withdrawal not implemented yet
  return c.json({ 
    error: 'Withdrawal not yet available',
    message: 'Payout methods coming soon: bank transfer, crypto, Stripe Connect'
  }, 501);
});

export default app;
