import { createRouter, handle } from '../../libraries/http.js';
import { logger } from '../../libraries/logger.js';
import { prisma } from '../../libraries/prisma.js';
import { redis } from '../../libraries/redis.js';
import { checkBucket } from '../../libraries/storage.js';

const TIMEOUT_MS = 3000;

const CHECKS = {
  postgresql: () => prisma.$queryRaw`SELECT 1`,
  redis: () => redis.ping(),
  minio: () => checkBucket(AbortSignal.timeout(TIMEOUT_MS)),
};

async function isHealthy(name) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
  });
  try {
    await Promise.race([CHECKS[name](), timeout]);
    return true;
  } catch (error) {
    logger.warn({ service: name, reason: error.name }, 'health check failed');
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export const healthRoutes = createRouter();

healthRoutes.get(
  '/health',
  handle(async (req, res) => {
    const names = Object.keys(CHECKS);
    const results = await Promise.all(names.map(isHealthy));
    const failed = names.filter((name, index) => !results[index]);
    if (failed.length) return res.status(503).json({ status: 'error', services: failed });
    res.json({ status: 'ok' });
  }),
);
