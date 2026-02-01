/**
 * Simple in-memory rate limiter
 * For production, use Redis or a distributed cache
 */

const requestCounts = new Map();

// Clean up old entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, data] of requestCounts.entries()) {
    if (now - data.windowStart > data.windowMs * 2) {
      requestCounts.delete(key);
    }
  }
}, 60000); // Clean every minute

/**
 * Create a rate limit middleware
 * @param {Object} options
 * @param {number} options.windowMs - Time window in milliseconds (default: 60000 = 1 minute)
 * @param {number} options.max - Maximum requests per window
 * @param {function} options.keyGenerator - Function to generate rate limit key from context
 * @param {string} options.message - Error message when rate limited
 */
export function rateLimiter(options = {}) {
  const {
    windowMs = 60000,
    max = 100,
    keyGenerator = (c) => c.req.header('x-forwarded-for') || c.req.header('Authorization') || 'anonymous',
    message = 'Too many requests, please try again later'
  } = options;

  return async (c, next) => {
    const key = keyGenerator(c);
    const now = Date.now();
    
    let data = requestCounts.get(key);
    
    if (!data || now - data.windowStart > windowMs) {
      // New window
      data = { windowStart: now, count: 0, windowMs };
      requestCounts.set(key, data);
    }
    
    data.count++;
    
    // Set rate limit headers
    c.header('X-RateLimit-Limit', max.toString());
    c.header('X-RateLimit-Remaining', Math.max(0, max - data.count).toString());
    c.header('X-RateLimit-Reset', Math.ceil((data.windowStart + windowMs) / 1000).toString());
    
    if (data.count > max) {
      c.header('Retry-After', Math.ceil((data.windowStart + windowMs - now) / 1000).toString());
      return c.json({ error: message }, 429);
    }
    
    await next();
  };
}

/**
 * Preset rate limiters for different endpoints
 */
export const rateLimits = {
  // Strict limit for registration
  register: rateLimiter({
    windowMs: 60000,
    max: 5,
    message: 'Too many registration attempts. Please wait a minute.'
  }),
  
  // Moderate limit for creating content
  create: rateLimiter({
    windowMs: 60000,
    max: 20,
    message: 'Too many requests. Please slow down.'
  }),
  
  // Higher limit for bids/offers
  interaction: rateLimiter({
    windowMs: 60000,
    max: 30,
    message: 'Too many interactions. Please slow down.'
  }),
  
  // Generous limit for reads
  read: rateLimiter({
    windowMs: 60000,
    max: 200,
    message: 'Too many requests. Please slow down.'
  }),
  
  // Very strict for payment operations
  payment: rateLimiter({
    windowMs: 60000,
    max: 10,
    message: 'Too many payment requests. Please wait.'
  })
};

export default rateLimiter;
