/**
 * Simple in-memory sliding-window rate limiter for Cloudflare Workers.
 * Best-effort per isolate (no shared KV required).
 */

const buckets = new Map();

const prune = (key, windowMs) => {
  const now = Date.now();
  const entries = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  buckets.set(key, entries);
  return entries;
};

/**
 * @param {{ windowMs?: number, max?: number, keyPrefix?: string }} opts
 */
const rateLimit = ({ windowMs = 60_000, max = 20, keyPrefix = 'rl' } = {}) => {
  return (req, res, next) => {
    try {
      const ip =
        req.headers['cf-connecting-ip'] ||
        req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
        req.ip ||
        'unknown';
      const key = `${keyPrefix}:${ip}`;
      const entries = prune(key, windowMs);
      if (entries.length >= max) {
        return res.status(429).json({
          success: false,
          message: 'Too many requests. Please try again shortly.',
        });
      }
      entries.push(Date.now());
      buckets.set(key, entries);
      return next();
    } catch {
      return next();
    }
  };
};

module.exports = { rateLimit };
