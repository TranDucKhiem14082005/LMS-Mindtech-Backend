import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { login } from '../src/components/auth/auth.service.js';
import { hashPassword } from '../src/components/auth/passwords.js';
import { ORIGIN, PASSWORD, client, createUser, guest, prisma, resetDatabaseHooks, server, unique } from './helpers/api.js';

resetDatabaseHooks();

const attempt = (identifier, password = PASSWORD, ip = '10.0.0.1') =>
  guest.post('/auth/login', { identifier, password }).set('X-Forwarded-For', ip);

describe('đăng nhập', () => {
  it('trả user và cookie an toàn, không lộ hash', async () => {
    const user = await createUser('student', { email: 'han@example.com' });
    for (const identifier of [user.username, ' HAN@example.com ']) {
      const res = await attempt(identifier);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body.data).sort()).toEqual(
        ['createdAt', 'email', 'fullName', 'hasAvatar', 'id', 'phone', 'role', 'settings', 'status', 'updatedAt', 'username'].sort(),
      );
      const [cookie] = res.headers['set-cookie'];
      expect(cookie).toMatch(/^__Host-sid=[\w-]{43}; /);
      for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) expect(cookie).toContain(flag);
      expect(cookie).not.toMatch(/Domain/i);

      const token = cookie.match(/=([\w-]+)/)[1];
      const stored = await prisma.session.findMany({ where: { userId: user.id } });
      expect(stored.some((session) => session.tokenHash.includes(token))).toBe(false);
      const me = await client(`__Host-sid=${token}`).get('/me');
      expect(me.body.data.id).toBe(user.id);
      expect(me.headers['cache-control']).toBe('no-store');
    }
  });

  it('sai mật khẩu và sai tài khoản trả cùng một lỗi', async () => {
    const user = await createUser('student');
    const wrongPassword = await attempt(user.username, 'sai-mat-khau');
    const wrongAccount = await attempt('khong-ton-tai', 'sai-mat-khau');
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body).toEqual(wrongAccount.body);
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('không chấp nhận phần thừa sau byte 72 của bcrypt', async () => {
    const password = 'a'.repeat(72);
    const user = await createUser('student', { passwordHash: await hashPassword(password) });
    expect((await attempt(user.username, password)).status).toBe(200);
    expect((await attempt(user.username, `${password}b`)).status).toBe(401);
  });

  it('chỉ báo tài khoản bị khóa khi đúng mật khẩu', async () => {
    const user = await createUser('student', { status: 'locked' });
    const right = await attempt(user.username);
    const wrong = await attempt(user.username, 'sai-mat-khau');
    expect([right.status, right.body.error.code]).toEqual([403, 'ACCOUNT_LOCKED']);
    expect([wrong.status, wrong.body.error.code]).toEqual([401, 'INVALID_CREDENTIALS']);
  });

  it('thiếu dữ liệu hoặc JSON hỏng trả 400', async () => {
    const missing = await guest.post('/auth/login', {});
    expect(missing.status).toBe(400);
    expect(missing.body.error.details.map((item) => item.field)).toEqual(['identifier', 'password']);
    const broken = await guest.post('/auth/login').type('json').send('{"a":');
    expect([broken.status, broken.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
  });

  it('không tạo phiên nếu mật khẩu đổi ngay trong lúc đăng nhập', async () => {
    const user = await createUser('student');
    await prisma.session.deleteMany({ where: { userId: user.id } });
    let release;
    const locked = new Promise((resolve) => (release = resolve));
    const newHash = await hashPassword('mat-khau-moi');
    let hasLock;
    const ready = new Promise((resolve) => (hasLock = resolve));
    const change = prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash: newHash } });
      hasLock();
      await locked;
    });
    await ready;
    const result = login({ identifier: user.username, password: PASSWORD, ip: '10.9.9.9' }).catch((error) => error);
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    await change;
    expect((await result).code).toBe('INVALID_CREDENTIALS');
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe('giới hạn đăng nhập', () => {
  it('chặn theo tài khoản và IP sau 5 lần sai', async () => {
    const user = await createUser('student', { email: `${unique('gioihan')}@example.com` });
    for (let index = 0; index < 5; index += 1) {
      expect((await attempt(index % 2 ? user.email : user.username, 'sai', '10.1.1.1')).status).toBe(401);
    }
    const blocked = await attempt(user.username, PASSWORD, '10.1.1.1');
    expect([blocked.status, blocked.body.error.code]).toEqual([429, 'RATE_LIMITED']);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(800);

    expect((await attempt(user.username, PASSWORD, '10.1.1.2')).status).toBe(200);
    const classmate = await createUser('student');
    expect((await attempt(classmate.username, PASSWORD, '10.1.1.1')).status).toBe(200);
  });

  it('request song song không vượt được giới hạn, đăng nhập đúng thì đếm lại', async () => {
    const user = await createUser('student');
    const results = await Promise.all(Array.from({ length: 12 }, () => attempt(user.username, 'sai', '10.2.2.2')));
    expect(results.filter((res) => res.status === 401)).toHaveLength(5);

    const other = await createUser('student');
    for (let round = 0; round < 2; round += 1) {
      for (let index = 0; index < 4; index += 1) await attempt(other.username, 'sai', '10.2.2.3');
      expect((await attempt(other.username, PASSWORD, '10.2.2.3')).status).toBe(200);
    }
  });
});

describe('phiên', () => {
  it('hết hạn khi không hoạt động hoặc quá thời gian tối đa', async () => {
    const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60_000);
    const idle = await createUser('student');
    await prisma.session.updateMany({ where: { userId: idle.id }, data: { lastSeenAt: minutesAgo(121) } });
    const expired = await createUser('student');
    await prisma.session.updateMany({ where: { userId: expired.id }, data: { expiresAt: minutesAgo(1) } });
    for (const user of [idle, expired]) {
      const res = await user.api.get('/me');
      expect([res.status, res.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
      expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    }
  });

  it('gia hạn khi hoạt động nhưng không ghi DB ở mọi request', async () => {
    const user = await createUser('student');
    const lastSeen = async () => (await prisma.session.findFirst({ where: { userId: user.id } })).lastSeenAt.getTime();
    const before = await lastSeen();
    await user.api.get('/me');
    expect(await lastSeen()).toBe(before);
    await prisma.session.updateMany({
      where: { userId: user.id },
      data: { lastSeenAt: new Date(Date.now() - 119 * 60_000) },
    });
    expect((await user.api.get('/me')).status).toBe(200);
    expect(Date.now() - (await lastSeen())).toBeLessThan(5000);
  });

  it('đăng xuất hủy đúng phiên hiện tại', async () => {
    const user = await createUser('student');
    const other = (await attempt(user.username)).headers['set-cookie'][0].split(';')[0];
    const res = await user.api.post('/auth/logout');
    expect(res.status).toBe(204);
    expect(res.headers['set-cookie'][0]).toMatch(/__Host-sid=;.*Expires=Thu, 01 Jan 1970/);
    expect((await user.api.get('/me')).status).toBe(401);
    expect((await client(other).get('/me')).status).toBe(200);
  });

  it('tài khoản bị khóa trực tiếp trong DB bị chặn ở request kế tiếp', async () => {
    const user = await createUser('teacher');
    await prisma.user.update({ where: { id: user.id }, data: { status: 'locked' } });
    expect((await user.api.get('/courses')).status).toBe(401);
  });

  it('/auth/session trả tài khoản của phiên, hoặc null khi không có phiên hợp lệ', async () => {
    const user = await createUser('student');
    const active = await user.api.get('/auth/session');
    expect([active.status, active.body.data.id]).toEqual([200, user.id]);
    expect(active.body.data.passwordHash).toBeUndefined();
    await prisma.session.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    for (const api of [user.api, guest, client('__Host-sid=abc')]) {
      const res = await api.get('/auth/session');
      expect([res.status, res.body]).toEqual([200, { data: null }]);
    }
  });

  it('không có cookie hoặc cookie lạ trả 401', async () => {
    expect((await guest.get('/me')).status).toBe(401);
    expect((await client('__Host-sid=abc').get('/me')).status).toBe(401);
    expect((await guest.post('/auth/logout')).status).toBe(401);
  });
});

describe('kiểm tra Origin', () => {
  it('từ chối Origin lạ, Origin null và thiếu Origin ở mọi request ghi', async () => {
    const user = await createUser('admin');
    const body = { identifier: user.username, password: PASSWORD };
    for (const origin of ['https://evil.example', 'null', undefined]) {
      const loginCall = request(server).post('/api/v1/auth/login');
      const writeCall = request(server).post('/api/v1/courses').set('Cookie', user.cookie);
      if (origin) for (const call of [loginCall, writeCall]) call.set('Origin', origin);
      for (const res of [await loginCall.send(body), await writeCall.send({ code: 'X', name: 'X' })]) {
        expect([res.status, res.body.error.code]).toEqual([403, 'INVALID_ORIGIN']);
      }
    }
    const read = await request(server).get('/api/v1/me').set('Cookie', user.cookie);
    expect(read.status).toBe(200);
  });

  it('CORS chỉ mở cho origin đã cấu hình', async () => {
    const allowed = await request(server).options('/api/v1/courses').set('Origin', ORIGIN).set('Access-Control-Request-Method', 'POST');
    expect(allowed.headers['access-control-allow-origin']).toBe(ORIGIN);
    const denied = await request(server).get('/api/v1/public/courses').set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
