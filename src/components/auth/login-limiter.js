import { createHash } from 'node:crypto';
import { config } from '../../config/index.js';
import { logger } from '../../libraries/logger.js';
import { reserve } from '../../libraries/rate-limiter.js';
import { redis } from '../../libraries/redis.js';

const { maxFailures, windowSeconds } = config.loginLimit;

const keyFor = (account, ip) =>
  `lms:v1:rate_limit:login:${createHash('sha256').update(`${account}|${ip}`).digest('hex')}`;

// Đếm trước khi so mật khẩu để các request song song không vượt được giới hạn.
export const reserveAttempt = (account, ip) =>
  reserve(keyFor(account, ip), {
    max: maxFailures,
    windowSeconds,
    message: (minutes) => `Bạn đã thử đăng nhập quá nhiều lần. Hãy thử lại sau ${minutes} phút.`,
  });

export const clearAttempts = (account, ip) =>
  redis.del(keyFor(account, ip)).catch((error) => logger.warn({ reason: error.message }, 'login limiter not cleared'));
