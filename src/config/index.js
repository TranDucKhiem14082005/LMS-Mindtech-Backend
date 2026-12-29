import dotenv from 'dotenv';
import { z } from 'zod';

if (process.env.NODE_ENV !== 'test') dotenv.config({ quiet: true });

const integer = (fallback, min = 1) => z.coerce.number().int().min(min).default(fallback);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: integer(4000, 0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'phải bắt đầu bằng postgresql://'),
  REDIS_URL: z.string().regex(/^rediss?:\/\//, 'phải bắt đầu bằng redis://'),
  MINIO_ENDPOINT: z.string().min(1),
  MINIO_PORT: integer(9000),
  MINIO_USE_SSL: z.enum(['true', 'false']).default('false'),
  MINIO_ACCESS_KEY: z.string().min(1),
  MINIO_SECRET_KEY: z.string().min(1),
  MINIO_BUCKET: z.string().min(3),
  APP_ORIGINS: z
    .string()
    .transform((value) => value.split(',').map((item) => item.trim()).filter(Boolean))
    .refine(
      (items) => items.length > 0 && items.every((item) => URL.canParse(item) && new URL(item).origin === item),
      'phải là danh sách origin, ví dụ https://lms.example.com',
    ),
  TRUST_PROXY: z.string().default('false'),
  SESSION_IDLE_MINUTES: integer(120),
  SESSION_MAX_DAYS: integer(7),
  BCRYPT_ROUNDS: integer(12, 4),
  LOGIN_MAX_FAILURES: integer(5),
  LOGIN_WINDOW_MINUTES: integer(15),
});

function parseTrustProxy(value) {
  if (value === 'false' || value === '') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

function loadConfig(env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => {
      const name = issue.path[0];
      return env[name] === undefined ? `  - ${name}: thiếu` : `  - ${name}: ${issue.message}`;
    });
    process.stderr.write(`Cấu hình không hợp lệ, xem .env.example:\n${lines.join('\n')}\n`);
    process.exit(1);
  }
  const values = result.data;
  return Object.freeze({
    env: values.NODE_ENV,
    port: values.PORT,
    logLevel: values.LOG_LEVEL,
    redisUrl: values.REDIS_URL,
    minio: {
      endpoint: `${values.MINIO_USE_SSL === 'true' ? 'https' : 'http'}://${values.MINIO_ENDPOINT}:${values.MINIO_PORT}`,
      accessKey: values.MINIO_ACCESS_KEY,
      secretKey: values.MINIO_SECRET_KEY,
      bucket: values.MINIO_BUCKET,
    },
    appOrigins: values.APP_ORIGINS,
    trustProxy: parseTrustProxy(values.TRUST_PROXY),
    session: {
      idleMs: values.SESSION_IDLE_MINUTES * 60_000,
      maxMs: values.SESSION_MAX_DAYS * 86_400_000,
    },
    bcryptRounds: values.BCRYPT_ROUNDS,
    loginLimit: { maxFailures: values.LOGIN_MAX_FAILURES, windowSeconds: values.LOGIN_WINDOW_MINUTES * 60 },
  });
}

export const config = loadConfig(process.env);
