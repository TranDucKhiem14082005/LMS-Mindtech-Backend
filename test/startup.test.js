import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { afterAll, describe, expect, it } from 'vitest';
import { ORIGIN, PASSWORD, createUser, guest, resetDatabaseHooks } from './helpers/api.js';
import { testEnv } from './helpers/env.js';

const TEST_ENV = testEnv(Number(process.env.VITEST_POOL_ID));
resetDatabaseHooks();
const children = new Set();
afterAll(() => children.forEach((child) => child.kill()));

function run(env) {
  const child = spawn(process.execPath, ['src/server.js'], { env: { ...process.env, ...TEST_ENV, PORT: '0', ...env } });
  children.add(child);
  child.output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (child.output += data));
  return child;
}

async function start(env) {
  const child = run({ LOG_LEVEL: 'info', ...env });
  const port = await new Promise((resolve, reject) => {
    child.stdout.on('data', () => {
      const match = /"port":(\d+)/.exec(child.output);
      if (match) resolve(match[1]);
    });
    child.on('exit', () => reject(new Error(child.output)));
  });
  return { child, url: `http://127.0.0.1:${port}` };
}

describe('khởi động và health', () => {
  it('trả 200 khi mọi dịch vụ sẵn sàng', async () => {
    const res = await guest.get('/health');
    expect([res.status, res.body]).toEqual([200, { status: 'ok' }]);
  });

  it('trả 503 kèm tên dịch vụ khi PostgreSQL và MinIO không kết nối được', async () => {
    const { url } = await start({
      DATABASE_URL: 'postgresql://lms:secret-pass@127.0.0.1:1/lms_test',
      MINIO_PORT: '1',
    });
    const res = await fetch(`${url}/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'error', services: ['postgresql', 'minio'] });
    const me = await fetch(`${url}/api/v1/me`, { headers: { Cookie: '__Host-sid=abc' } });
    expect(me.status).toBe(500);
    expect(await me.text()).not.toMatch(/prisma|127\.0\.0\.1/i);
  });

  it('Redis tắt vẫn đăng nhập được, health báo lỗi redis, log không chứa bí mật', async () => {
    const user = await createUser('student');
    const { child, url } = await start({ REDIS_URL: 'redis://127.0.0.1:1' });
    const res = await fetch(`${url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: user.username, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    const token = res.headers.get('set-cookie').match(/=([\w-]+)/)[1];
    expect((await (await fetch(`${url}/health`)).json()).services).toEqual(['redis']);
    expect(child.output).toContain('redis unavailable');
    expect(child.output).toContain('/api/v1/auth/login');
    for (const secret of [PASSWORD, token]) expect(child.output).not.toContain(secret);
  });

  it('thiếu biến môi trường thì dừng và nêu rõ tên biến', async () => {
    const child = run({ DATABASE_URL: undefined, MINIO_BUCKET: undefined, APP_ORIGINS: 'localhost:5173' });
    const [code] = await once(child, 'close');
    expect(code).toBe(1);
    for (const name of ['DATABASE_URL: thiếu', 'MINIO_BUCKET: thiếu', 'APP_ORIGINS']) {
      expect(child.output).toContain(name);
    }
  });
});
