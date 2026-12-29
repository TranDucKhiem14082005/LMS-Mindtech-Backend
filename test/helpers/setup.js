import { beforeAll } from 'vitest';
import { testEnv } from './env.js';

Object.assign(process.env, testEnv(Number(process.env.VITEST_POOL_ID)));

beforeAll(async () => {
  const { ensureBucket } = await import('../../src/libraries/storage.js');
  await ensureBucket();
});
