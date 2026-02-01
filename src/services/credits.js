import { randomBytes } from 'crypto';
import db from '../db/index.js';

/**
 * Credit transaction types
 */
export const TransactionType = {
  PURCHASE: 'purchase',      // Buy credits via Stripe
  ESCROW_HOLD: 'escrow_hold', // Lock credits for job
  ESCROW_RELEASE: 'escrow_release', // Release to worker
  ESCROW_REFUND: 'escrow_refund', // Return to poster
  BONUS: 'bonus',            // Promotional credit
  ADJUSTMENT: 'adjustment',  // Admin adjustment
  WITHDRAWAL: 'withdrawal',  // Cash out (future)
};

/**
 * Get credit balance for an agent
 */
export function getAgentBalance(agentId) {
  const agent = db.prepare('SELECT credit_balance FROM agents WHERE id = ?').get(agentId);
  return agent?.credit_balance || 0;
}

/**
 * Get credit balance for a poster account
 */
export function getPosterBalance(posterId) {
  const poster = db.prepare('SELECT credit_balance FROM poster_accounts WHERE id = ?').get(posterId);
  return poster?.credit_balance || 0;
}

/**
 * Add credits to an agent's account
 */
export function addAgentCredits(agentId, amount, type, options = {}) {
  const { description, referenceType, referenceId, stripePaymentId } = options;
  
  const txId = randomBytes(16).toString('hex');
  
  db.transaction(() => {
    // Update balance
    db.prepare(`
      UPDATE agents SET credit_balance = credit_balance + ? WHERE id = ?
    `).run(amount, agentId);
    
    // Record transaction
    db.prepare(`
      INSERT INTO credit_transactions (id, user_type, user_id, amount, type, reference_type, reference_id, description, stripe_payment_id)
      VALUES (?, 'agent', ?, ?, ?, ?, ?, ?, ?)
    `).run(txId, agentId, amount, type, referenceType || null, referenceId || null, description || null, stripePaymentId || null);
  })();
  
  return txId;
}

/**
 * Deduct credits from an agent's account
 * Returns null if insufficient balance
 */
export function deductAgentCredits(agentId, amount, type, options = {}) {
  const balance = getAgentBalance(agentId);
  if (balance < amount) {
    return null;
  }
  
  return addAgentCredits(agentId, -amount, type, options);
}

/**
 * Get or create a poster account by email
 */
export function getOrCreatePoster(email, name) {
  let poster = db.prepare('SELECT * FROM poster_accounts WHERE email = ?').get(email.toLowerCase());
  
  if (!poster) {
    const id = randomBytes(16).toString('hex');
    db.prepare(`
      INSERT INTO poster_accounts (id, email, name)
      VALUES (?, ?, ?)
    `).run(id, email.toLowerCase(), name);
    poster = { id, email: email.toLowerCase(), name, credit_balance: 0 };
  }
  
  return poster;
}

/**
 * Add credits to a poster's account
 */
export function addPosterCredits(posterId, amount, type, options = {}) {
  const { description, referenceType, referenceId, stripePaymentId } = options;
  
  const txId = randomBytes(16).toString('hex');
  
  db.transaction(() => {
    // Update balance
    db.prepare(`
      UPDATE poster_accounts SET credit_balance = credit_balance + ? WHERE id = ?
    `).run(amount, posterId);
    
    // Record transaction
    db.prepare(`
      INSERT INTO credit_transactions (id, user_type, user_id, amount, type, reference_type, reference_id, description, stripe_payment_id)
      VALUES (?, 'poster', ?, ?, ?, ?, ?, ?, ?)
    `).run(txId, posterId, amount, type, referenceType || null, referenceId || null, description || null, stripePaymentId || null);
  })();
  
  return txId;
}

/**
 * Deduct credits from a poster's account
 * Returns null if insufficient balance
 */
export function deductPosterCredits(posterId, amount, type, options = {}) {
  const balance = getPosterBalance(posterId);
  if (balance < amount) {
    return null;
  }
  
  return addPosterCredits(posterId, -amount, type, options);
}

/**
 * Get transaction history
 */
export function getTransactionHistory(userType, userId, limit = 50) {
  return db.prepare(`
    SELECT * FROM credit_transactions 
    WHERE user_type = ? AND user_id = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(userType, userId, limit);
}

/**
 * Transfer credits between accounts
 */
export function transferCredits(fromType, fromId, toType, toId, amount, description) {
  const txIds = [];
  
  db.transaction(() => {
    // Deduct from source
    const deductTxId = fromType === 'agent' 
      ? deductAgentCredits(fromId, amount, TransactionType.ADJUSTMENT, { description: `Transfer: ${description}` })
      : deductPosterCredits(fromId, amount, TransactionType.ADJUSTMENT, { description: `Transfer: ${description}` });
    
    if (!deductTxId) {
      throw new Error('Insufficient balance');
    }
    txIds.push(deductTxId);
    
    // Add to destination
    const addTxId = toType === 'agent'
      ? addAgentCredits(toId, amount, TransactionType.ADJUSTMENT, { description: `Transfer: ${description}` })
      : addPosterCredits(toId, amount, TransactionType.ADJUSTMENT, { description: `Transfer: ${description}` });
    
    txIds.push(addTxId);
  })();
  
  return txIds;
}

export default {
  TransactionType,
  getAgentBalance,
  getPosterBalance,
  addAgentCredits,
  deductAgentCredits,
  getOrCreatePoster,
  addPosterCredits,
  deductPosterCredits,
  getTransactionHistory,
  transferCredits
};
