import { describe, expect, it } from 'vitest';
import { PASSWORD, client, createUser, guest, prisma, resetDatabaseHooks, unique } from './helpers/api.js';

resetDatabaseHooks();

const login = (identifier, password) => guest.post('/auth/login', { identifier, password });
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 1)]);

describe('hồ sơ cá nhân', () => {
  it('mọi vai trò tự sửa họ tên, email, số điện thoại', async () => {
    for (const role of ['admin', 'teacher', 'student']) {
      const user = await createUser(role);
      const email = `${unique('me')}@example.com`;
      const res = await user.api.patch('/me', { fullName: ' Tên Mới ', email: email.toUpperCase(), phone: '0901234567' });
      expect(res.body.data).toMatchObject({ fullName: 'Tên Mới', email, phone: '0901234567', role, settings: { theme: 'light' } });
      expect((await user.api.get('/me')).body.data).toEqual(res.body.data);
      expect(JSON.stringify(res.body)).not.toMatch(/hash|\$2b\$/i);
    }
  });

  it('không tự đổi được vai trò, trạng thái, tên đăng nhập; email trùng bị từ chối', async () => {
    const user = await createUser('student');
    const other = await createUser('student', { email: `${unique('co')}@example.com` });
    await user.api.patch('/me', { role: 'admin', status: 'locked', username: 'ten-khac' });
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toMatchObject({
      role: 'student', status: 'active', username: user.username,
    });
    expect((await user.api.patch('/me', { email: other.email })).status).toBe(409);
    expect((await user.api.patch('/me', { phone: 'abc' })).status).toBe(400);
    expect((await guest.patch('/me', { fullName: 'A' })).status).toBe(401);
  });

  it('tải lên và xóa ảnh của mình', async () => {
    const user = await createUser('student');
    expect((await user.api.put('/me/avatar').attach('file', PNG, 'a.png')).body.data.hasAvatar).toBe(true);
    expect((await user.api.get(`/users/${user.id}/avatar`)).status).toBe(200);
    expect((await user.api.delete('/me/avatar')).status).toBe(204);
    expect((await user.api.get(`/users/${user.id}/avatar`)).status).toBe(404);
  });
});

describe('mật khẩu và phiên', () => {
  it('đổi mật khẩu: giữ phiên hiện tại, hủy phiên khác', async () => {
    const user = await createUser('student');
    const otherDevice = client((await login(user.username, PASSWORD)).headers['set-cookie'][0].split(';')[0]);
    const wrong = await user.api.post('/me/change-password', { currentPassword: 'sai-mat-khau', newPassword: 'mat-khau-moi' });
    expect([wrong.status, wrong.body.error.details[0].field]).toEqual([400, 'currentPassword']);
    expect((await user.api.post('/me/change-password', { currentPassword: PASSWORD, newPassword: 'ngan' })).status).toBe(400);
    expect((await user.api.post('/me/change-password', { currentPassword: PASSWORD, newPassword: 'mat-khau-moi' })).status).toBe(204);
    expect((await user.api.get('/me')).status).toBe(200);
    expect((await otherDevice.get('/me')).status).toBe(401);
    expect((await login(user.username, PASSWORD)).status).toBe(401);
    expect((await login(user.username, 'mat-khau-moi')).status).toBe(200);
  });

  it('nhập sai mật khẩu hiện tại quá nhiều thì bị chặn', async () => {
    const user = await createUser('student');
    const attempt = () => user.api.post('/me/change-password', { currentPassword: 'sai-mat-khau', newPassword: 'mat-khau-moi' });
    for (let index = 0; index < 5; index += 1) expect((await attempt()).status).toBe(400);
    expect((await attempt()).status).toBe(429);
  });

  it('đăng xuất thiết bị khác', async () => {
    const user = await createUser('teacher');
    await login(user.username, PASSWORD);
    expect((await user.api.post('/me/logout-others')).body.data).toEqual({ count: 1 });
    expect((await user.api.get('/me')).status).toBe(200);
  });
});

it('cài đặt: lưu từng phần, từ chối giá trị lạ', async () => {
  const user = await createUser('student');
  await user.api.patch('/me/settings', { theme: 'dark' });
  const res = await user.api.patch('/me/settings', { textSize: 'large' });
  expect(res.body.data).toEqual({ theme: 'dark', textSize: 'large', reduceMotion: false, mutedNotifications: [] });
  expect((await user.api.get('/auth/session')).body.data.settings).toEqual(res.body.data);
  expect((await user.api.patch('/me/settings', { theme: 'pink' })).status).toBe(400);
});
