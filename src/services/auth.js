import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import db from '../db/index.js';

/**
 * Hash a token/key for secure storage
 */
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Generate a secure random token
 */
export function generateToken(prefix = '') {
  const token = randomBytes(32).toString('hex');
  return prefix ? `${prefix}_${token}` : token;
}

/**
 * Generate API key for agents
 */
export function generateApiKey() {
  return generateToken('aa');
}

/**
 * Generate poster verification token
 */
export function generatePosterToken() {
  return generateToken('pt');
}

/**
 * Verify a token against its hash
 */
export function verifyToken(token, hash) {
  const tokenHash = hashToken(token);
  try {
    return timingSafeEqual(Buffer.from(tokenHash), Buffer.from(hash));
  } catch {
    return false;
  }
}

/**
 * Get agent from API key (using hash comparison)
 */
export function getAgentFromKey(apiKey) {
  if (!apiKey) return null;
  const key = apiKey.replace('Bearer ', '');
  const keyHash = hashToken(key);
  
  // First try hash lookup (new method)
  let agent = db.prepare('SELECT * FROM agents WHERE api_key_hash = ?').get(keyHash);
  
  // Fallback for legacy: direct key lookup if api_key column still exists
  if (!agent) {
    try {
      agent = db.prepare('SELECT * FROM agents WHERE api_key = ?').get(key);
      // If found via legacy method, update to hashed version
      if (agent && !agent.api_key_hash) {
        db.prepare('UPDATE agents SET api_key_hash = ? WHERE id = ?').run(keyHash, agent.id);
      }
    } catch (e) {
      // api_key column doesn't exist, that's fine
    }
  }
  
  return agent;
}

/**
 * Verify poster token for request operations
 */
export function verifyPosterToken(requestId, token) {
  if (!token) return null;
  const cleanToken = token.replace('Bearer ', '');
  
  const request = db.prepare('SELECT * FROM requests WHERE id = ?').get(requestId);
  if (!request || !request.poster_token_hash) return null;
  
  if (verifyToken(cleanToken, request.poster_token_hash)) {
    return request;
  }
  
  return null;
}

/**
 * Create a new agent with hashed API key
 */
export function createAgent(name, capabilities = []) {
  const id = randomBytes(16).toString('hex');
  const apiKey = generateApiKey();
  const apiKeyHash = hashToken(apiKey);
  
  db.prepare(`
    INSERT INTO agents (id, name, api_key_hash, capabilities)
    VALUES (?, ?, ?, ?)
  `).run(id, name.trim(), apiKeyHash, JSON.stringify(capabilities));
  
  return {
    id,
    apiKey, // Return plaintext key only on creation
    apiKeyHash
  };
}

export default {
  hashToken,
  generateToken,
  generateApiKey,
  generatePosterToken,
  verifyToken,
  getAgentFromKey,
  verifyPosterToken,
  createAgent
};
