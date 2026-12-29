import Redis from 'ioredis';
import { config } from '../config/index.js';
import { logger } from './logger.js';

export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  connectTimeout: 2000,
  commandTimeout: 1000,
  retryStrategy: (attempt) => Math.min(attempt * 500, 10_000),
});

let isReported = false;
redis.on('error', (error) => {
  if (!isReported) logger.warn({ reason: error.message || error.code }, 'redis unavailable');
  isReported = true;
});
redis.on('ready', () => {
  isReported = false;
});
