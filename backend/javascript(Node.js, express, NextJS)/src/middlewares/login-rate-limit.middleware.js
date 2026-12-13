const ApiError = require('../utils/ApiError');

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 10;
const MAX_TRACKED_CLIENTS = 10000;

// Creates an in-memory, per-process, IP-keyed limiter for login attempts.
// Keying by IP (not email) avoids revealing whether a particular account exists.
function createLoginRateLimiter({
  windowMs = DEFAULT_WINDOW_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
} = {}) {
  const attempts = new Map();

  function loginRateLimiter(request, response, next) {
    const now = Date.now();

    if (attempts.size > MAX_TRACKED_CLIENTS) {
      for (const [key, entry] of attempts) {
        if (now >= entry.resetAt) {
          attempts.delete(key);
        }
      }
    }

    const key = request.ip || request.socket?.remoteAddress || 'unknown';
    const entry = attempts.get(key);

    if (!entry || now >= entry.resetAt) {
      attempts.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    entry.count += 1;

    if (entry.count > maxAttempts) {
      response.set(
        'Retry-After',
        String(Math.ceil((entry.resetAt - now) / 1000))
      );
      return next(
        new ApiError(429, 'Too many login attempts. Please try again later.')
      );
    }

    return next();
  }

  loginRateLimiter.reset = () => attempts.clear();

  return loginRateLimiter;
}

module.exports = { createLoginRateLimiter };
