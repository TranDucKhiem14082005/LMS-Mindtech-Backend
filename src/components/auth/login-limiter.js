import { createHash } from 'node:crypto';
import { config } from '../../config/index.js';
import { AppError } from '../../libraries/errors.js';
import { logger } from '../../libraries/logger.js';
import { redis } from '../../libraries/redis.js';

const { maxFailures, windowSeconds } = config.loginLimit;

const RESERVE_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('TTL', KEYS[1]) }`;

const keyFor = (account, ip) =>
  `lms:v1:rate_limit:login:${createHash('sha256').update(`${account}|${ip}`).digest('hex')}`;

const warn = (error) => logger.warn({ reason: error.message }, 'login limiter skipped: redis unavailable');

// Đếm trước khi so mật khẩu để các request song song không vượt được giới hạn.
export async function reserveAttempt(account, ip) {
  let result;
  try {
    result = await redis.eval(RESERVE_SCRIPT, 1, keyFor(account, ip), windowSeconds);
  } catch (error) {
    warn(error);
    return;
  }
  const [count, ttl] = result;
  if (count <= maxFailures) return;
  const minutes = Math.max(1, Math.ceil(ttl / 60));
  throw new AppError(429, 'RATE_LIMITED', `Bạn đã thử đăng nhập quá nhiều lần. Hãy thử lại sau ${minutes} phút.`, {
    headers: { 'Retry-After': String(Math.max(1, ttl)) },
  });
}

export const clearAttempts = (account, ip) => redis.del(keyFor(account, ip)).catch(warn);
