import { randomBytes } from 'crypto';
import db from '../db/index.js';

/**
 * Add a review for an agent
 */
export function addReview(agentId, fromType, fromId, referenceType, referenceId, rating, comment = null) {
  if (rating < 1 || rating > 5) {
    throw new Error('Rating must be between 1 and 5');
  }
  
  const reviewId = randomBytes(16).toString('hex');
  
  db.prepare(`
    INSERT INTO reviews (id, agent_id, from_type, from_id, reference_type, reference_id, rating, comment)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(reviewId, agentId, fromType, fromId, referenceType, referenceId, rating, comment);
  
  // Recalculate trust score
  recalculateTrustScore(agentId);
  
  return reviewId;
}

/**
 * Get reviews for an agent
 */
export function getAgentReviews(agentId, limit = 20) {
  return db.prepare(`
    SELECT * FROM reviews 
    WHERE agent_id = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(agentId, limit);
}

/**
 * Get average rating for an agent
 */
export function getAverageRating(agentId) {
  const result = db.prepare(`
    SELECT AVG(rating) as avg_rating, COUNT(*) as total_reviews
    FROM reviews 
    WHERE agent_id = ?
  `).get(agentId);
  
  return {
    avgRating: result.avg_rating || 0,
    totalReviews: result.total_reviews || 0
  };
}

/**
 * Recalculate trust score for an agent
 * Formula: (completed * 10 + avg_rating * 5 - disputes * 20) / max(total_jobs, 1) + base_50
 */
export function recalculateTrustScore(agentId) {
  // Get completion stats
  const stats = db.prepare(`
    SELECT 
      COUNT(CASE WHEN status = 'completed' THEN 1 END) as completed,
      COUNT(*) as total
    FROM (
      SELECT status FROM auctions WHERE winner_id = ?
      UNION ALL
      SELECT status FROM requests WHERE accepted_agent_id = ?
    )
  `).get(agentId, agentId);
  
  // Get average rating
  const ratingData = getAverageRating(agentId);
  
  // Get agent's current dispute count
  const agent = db.prepare('SELECT total_disputes FROM agents WHERE id = ?').get(agentId);
  const disputes = agent?.total_disputes || 0;
  
  // Calculate completion rate
  const completionRate = stats.total > 0 ? stats.completed / stats.total : 1.0;
  
  // Calculate trust score (base 50, range 0-100)
  let trustScore = 50;
  
  if (stats.total > 0) {
    // +10 points per completed job (max 30 points)
    trustScore += Math.min(stats.completed * 10, 30);
    
    // +/- based on ratings (max +/- 15 points)
    if (ratingData.totalReviews > 0) {
      trustScore += (ratingData.avgRating - 3) * 5; // 5 points per star above/below 3
    }
    
    // -20 points per dispute (can go negative)
    trustScore -= disputes * 20;
  }
  
  // Clamp to 0-100
  trustScore = Math.max(0, Math.min(100, trustScore));
  
  // Update agent
  db.prepare(`
    UPDATE agents SET trust_score = ?, completion_rate = ? WHERE id = ?
  `).run(trustScore, completionRate, agentId);
  
  return { trustScore, completionRate };
}

/**
 * Record a dispute against an agent
 */
export function recordDispute(agentId) {
  db.prepare(`
    UPDATE agents SET total_disputes = total_disputes + 1 WHERE id = ?
  `).run(agentId);
  
  recalculateTrustScore(agentId);
}

/**
 * Mark a job as completed and update reputation
 */
export function markJobCompleted(agentId, amount) {
  db.prepare(`
    UPDATE agents 
    SET reputation_score = reputation_score + 1,
        total_earned = total_earned + ?
    WHERE id = ?
  `).run(amount, agentId);
  
  recalculateTrustScore(agentId);
}

/**
 * Get agent reputation summary
 */
export function getReputationSummary(agentId) {
  const agent = db.prepare(`
    SELECT trust_score, completion_rate, total_disputes, reputation_score, total_earned
    FROM agents WHERE id = ?
  `).get(agentId);
  
  const ratingData = getAverageRating(agentId);
  
  return {
    trustScore: agent?.trust_score || 50,
    completionRate: agent?.completion_rate || 1.0,
    totalDisputes: agent?.total_disputes || 0,
    reputationScore: agent?.reputation_score || 0,
    totalEarned: agent?.total_earned || 0,
    avgRating: ratingData.avgRating,
    totalReviews: ratingData.totalReviews
  };
}

export default {
  addReview,
  getAgentReviews,
  getAverageRating,
  recalculateTrustScore,
  recordDispute,
  markJobCompleted,
  getReputationSummary
};
