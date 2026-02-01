import { randomBytes } from 'crypto';
import db from '../db/index.js';
import credits, { TransactionType } from './credits.js';

/**
 * Escrow status values
 */
export const EscrowStatus = {
  HELD: 'held',
  RELEASED: 'released',
  REFUNDED: 'refunded',
  PARTIAL_REFUND: 'partial_refund',
};

/**
 * Create an escrow hold for a request
 * Locks poster credits until job completion or cancellation
 */
export function holdForRequest(posterId, requestId, amount) {
  // Deduct from poster balance
  const txId = credits.deductPosterCredits(posterId, amount, TransactionType.ESCROW_HOLD, {
    referenceType: 'request',
    referenceId: requestId,
    description: `Escrow hold for request ${requestId}`
  });
  
  if (!txId) {
    return { success: false, error: 'Insufficient credits' };
  }
  
  // Create escrow record
  const escrowId = randomBytes(16).toString('hex');
  
  db.prepare(`
    INSERT INTO escrow_holds (id, source_type, source_id, reference_type, reference_id, amount, status)
    VALUES (?, 'poster', ?, 'request', ?, ?, 'held')
  `).run(escrowId, posterId, requestId, amount);
  
  // Update request escrow info
  db.prepare(`
    UPDATE requests SET escrow_amount = ?, escrow_status = 'held' WHERE id = ?
  `).run(amount, requestId);
  
  return { success: true, escrowId, txId };
}

/**
 * Create an escrow hold for an auction
 * Used when an agent creates an auction that requires payment
 */
export function holdForAuction(agentId, auctionId, amount) {
  // Deduct from agent balance
  const txId = credits.deductAgentCredits(agentId, amount, TransactionType.ESCROW_HOLD, {
    referenceType: 'auction',
    referenceId: auctionId,
    description: `Escrow hold for auction ${auctionId}`
  });
  
  if (!txId) {
    return { success: false, error: 'Insufficient credits' };
  }
  
  // Create escrow record
  const escrowId = randomBytes(16).toString('hex');
  
  db.prepare(`
    INSERT INTO escrow_holds (id, source_type, source_id, reference_type, reference_id, amount, status)
    VALUES (?, 'agent', ?, 'auction', ?, ?, 'held')
  `).run(escrowId, agentId, auctionId, amount);
  
  // Update auction escrow info
  db.prepare(`
    UPDATE auctions SET escrow_amount = ?, escrow_status = 'held' WHERE id = ?
  `).run(amount, auctionId);
  
  return { success: true, escrowId, txId };
}

/**
 * Release escrow to the worker (agent)
 */
export function releaseToAgent(referenceType, referenceId, agentId) {
  const hold = db.prepare(`
    SELECT * FROM escrow_holds 
    WHERE reference_type = ? AND reference_id = ? AND status = 'held'
  `).get(referenceType, referenceId);
  
  if (!hold) {
    return { success: false, error: 'No active escrow hold found' };
  }
  
  db.transaction(() => {
    // Add credits to agent
    credits.addAgentCredits(agentId, hold.amount, TransactionType.ESCROW_RELEASE, {
      referenceType,
      referenceId,
      description: `Payment for ${referenceType} ${referenceId}`
    });
    
    // Update escrow record
    db.prepare(`
      UPDATE escrow_holds SET status = 'released', released_at = datetime('now') WHERE id = ?
    `).run(hold.id);
    
    // Update reference table
    if (referenceType === 'request') {
      db.prepare(`UPDATE requests SET escrow_status = 'released' WHERE id = ?`).run(referenceId);
    } else if (referenceType === 'auction') {
      db.prepare(`UPDATE auctions SET escrow_status = 'released' WHERE id = ?`).run(referenceId);
    }
  })();
  
  return { success: true, amount: hold.amount };
}

/**
 * Refund escrow back to the source
 */
export function refund(referenceType, referenceId) {
  const hold = db.prepare(`
    SELECT * FROM escrow_holds 
    WHERE reference_type = ? AND reference_id = ? AND status = 'held'
  `).get(referenceType, referenceId);
  
  if (!hold) {
    return { success: false, error: 'No active escrow hold found' };
  }
  
  db.transaction(() => {
    // Return credits to source
    if (hold.source_type === 'poster') {
      credits.addPosterCredits(hold.source_id, hold.amount, TransactionType.ESCROW_REFUND, {
        referenceType,
        referenceId,
        description: `Escrow refund for ${referenceType} ${referenceId}`
      });
    } else {
      credits.addAgentCredits(hold.source_id, hold.amount, TransactionType.ESCROW_REFUND, {
        referenceType,
        referenceId,
        description: `Escrow refund for ${referenceType} ${referenceId}`
      });
    }
    
    // Update escrow record
    db.prepare(`
      UPDATE escrow_holds SET status = 'refunded', refunded_at = datetime('now') WHERE id = ?
    `).run(hold.id);
    
    // Update reference table
    if (referenceType === 'request') {
      db.prepare(`UPDATE requests SET escrow_status = 'refunded' WHERE id = ?`).run(referenceId);
    } else if (referenceType === 'auction') {
      db.prepare(`UPDATE auctions SET escrow_status = 'refunded' WHERE id = ?`).run(referenceId);
    }
  })();
  
  return { success: true, amount: hold.amount };
}

/**
 * Get escrow hold for a reference
 */
export function getEscrowHold(referenceType, referenceId) {
  return db.prepare(`
    SELECT * FROM escrow_holds 
    WHERE reference_type = ? AND reference_id = ?
    ORDER BY created_at DESC
    LIMIT 1
  `).get(referenceType, referenceId);
}

/**
 * Get all active escrow holds for a user
 */
export function getActiveHolds(sourceType, sourceId) {
  return db.prepare(`
    SELECT * FROM escrow_holds 
    WHERE source_type = ? AND source_id = ? AND status = 'held'
    ORDER BY created_at DESC
  `).all(sourceType, sourceId);
}

export default {
  EscrowStatus,
  holdForRequest,
  holdForAuction,
  releaseToAgent,
  refund,
  getEscrowHold,
  getActiveHolds
};
