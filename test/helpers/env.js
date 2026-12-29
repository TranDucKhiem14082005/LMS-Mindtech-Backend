export const WORKERS = 3;

const databaseUrl =
  process.env.TEST_DATABASE_URL ?? 'postgresql://lms:lms_dev_password@127.0.0.1:5433/lms_test?schema=public';
const redisUrl = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6380';

// Mỗi worker dùng database, Redis db và bucket riêng để các tệp test chạy song song.
export function testEnv(worker) {
  const url = new URL(databaseUrl);
  if (worker) url.pathname += `_${worker}`;
  return {
    NODE_ENV: 'test',
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    DATABASE_URL: url.href,
    REDIS_URL: `${redisUrl}/${15 - (worker ?? 0)}`,
    MINIO_ENDPOINT: process.env.TEST_MINIO_ENDPOINT ?? '127.0.0.1',
    MINIO_PORT: process.env.TEST_MINIO_PORT ?? '9000',
    MINIO_USE_SSL: 'false',
    MINIO_ACCESS_KEY: process.env.TEST_MINIO_ACCESS_KEY ?? 'lms_minio',
    MINIO_SECRET_KEY: process.env.TEST_MINIO_SECRET_KEY ?? 'lms_minio_dev_password',
    MINIO_BUCKET: `lms-test-${worker ?? 0}`,
    APP_ORIGINS: 'http://localhost:5173,http://localhost:3000',
    TRUST_PROXY: 'loopback',
    SESSION_IDLE_MINUTES: '120',
    SESSION_MAX_DAYS: '7',
    BCRYPT_ROUNDS: '4',
    LOGIN_MAX_FAILURES: '5',
    LOGIN_WINDOW_MINUTES: '15',
    AWS_SDK_JS_NODE_VERSION_SUPPORT_WARNING_DISABLED: 'true',
    SEED_PASSWORD: 'seed-password-1',
  };
}
