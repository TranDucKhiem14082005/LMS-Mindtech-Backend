import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { WORKERS, testEnv } from './env.js';

const databaseName = (url) => new URL(url).pathname.slice(1);

export default async function setup() {
  const env = testEnv();
  const template = databaseName(env.DATABASE_URL);
  if (!template.endsWith('_test')) throw new Error(`Từ chối chạy test trên database "${template}".`);

  const adminUrl = new URL(env.DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const client = new PrismaClient({ datasourceUrl: adminUrl.href });
  const recreate = async (name, source = 'template1') => {
    await client.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await client.$executeRawUnsafe(`CREATE DATABASE "${name}" TEMPLATE "${source}"`);
  };

  await recreate(template);
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: { ...process.env, ...env },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let worker = 1; worker <= WORKERS; worker += 1) {
    await recreate(databaseName(testEnv(worker).DATABASE_URL), template);
  }
  await client.$disconnect();
}
