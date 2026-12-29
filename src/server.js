import { once } from 'node:events';
import { createApp } from './app.js';
import { deleteExpiredSessions } from './components/auth/sessions.repository.js';
import { config } from './config/index.js';
import { logger } from './libraries/logger.js';
import { prisma } from './libraries/prisma.js';
import { redis } from './libraries/redis.js';
import { closeStorage, ensureBucket } from './libraries/storage.js';

const BUCKET_RETRY_MS = 10_000;
const CLEANUP_INTERVAL_MS = 3_600_000;
const SHUTDOWN_TIMEOUT_MS = 10_000;
const REDIS_WAIT_MS = 3000;
const UPLOAD_TIMEOUT_MS = 3_600_000;

let isStopping = false;

async function prepareBucket() {
  try {
    await ensureBucket();
  } catch (error) {
    if (isStopping) return;
    logger.warn({ reason: error.message || error.name }, 'object storage unavailable, retrying');
    setTimeout(prepareBucket, BUCKET_RETRY_MS).unref();
  }
}

const cleanUpSessions = () =>
  deleteExpiredSessions().catch((error) => logger.warn({ reason: error.message }, 'session cleanup failed'));

// Chờ Redis để giới hạn đăng nhập có hiệu lực từ request đầu; Redis lỗi thì vẫn chạy tiếp.
if (redis.status !== 'ready') {
  await once(redis, 'ready', { signal: AbortSignal.timeout(REDIS_WAIT_MS) }).catch(() => {});
}

const server = createApp().listen(config.port, () => {
  logger.info({ port: server.address().port, env: config.env }, 'api listening');
});
// Mặc định 5 phút không đủ để tải video 500 MB lên bằng mạng chậm.
server.requestTimeout = UPLOAD_TIMEOUT_MS;

prepareBucket();
cleanUpSessions();
setInterval(cleanUpSessions, CLEANUP_INTERVAL_MS).unref();

async function shutdown(signal) {
  if (isStopping) return;
  isStopping = true;
  logger.info({ signal }, 'shutting down');
  setTimeout(() => {
    logger.warn('shutdown timed out');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
  redis.disconnect();
  closeStorage();
  logger.info('stopped');
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
