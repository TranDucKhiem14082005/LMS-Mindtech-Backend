import { AppError } from './errors.js';
import { logger } from './logger.js';
import { redis } from './redis.js';

const RESERVE_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('TTL', KEYS[1]) }`;

// Redis hỏng thì bỏ qua giới hạn, không chặn người dùng.
export async function reserve(key, { max, windowSeconds, message }) {
  let result;
  try {
    result = await redis.eval(RESERVE_SCRIPT, 1, key, windowSeconds);
  } catch (error) {
    logger.warn({ reason: error.message }, 'rate limiter skipped: redis unavailable');
    return;
  }
  const [count, ttl] = result;
  if (count <= max) return;
  const seconds = Math.max(1, ttl);
  throw new AppError(429, 'RATE_LIMITED', message(Math.ceil(seconds / 60)), { headers: { 'Retry-After': String(seconds) } });
}
