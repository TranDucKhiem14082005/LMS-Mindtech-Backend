import { beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, client, createUser, guest, prisma, resetDatabaseHooks, unique } from './helpers/api.js';

resetDatabaseHooks();
let admin;
beforeAll(async () => {
  admin = await createUser('admin', { fullName: 'Quản Trị' });
});

const login = (identifier, password) => guest.post('/auth/login', { identifier, password });

describe('tạo và sửa tài khoản', () => {
  it('tạo giáo viên và học sinh rồi đăng nhập được', async () => {
    for (const role of ['teacher', 'student']) {
      const username = unique('moi');
      const res = await admin.api.post('/users', {
        fullName: '  Đỗ Thị Ánh  ',
        username: username.toUpperCase(),
        email: `${username}@Example.com`,
        password: 'mật khẩu tốt',
        role,
        phone: '',
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        fullName: 'Đỗ Thị Ánh',
        username,
        email: `${username}@example.com`,
        role,
        status: 'active',
        phone: null,
        hasAvatar: false,
      });
      expect(JSON.stringify(res.body)).not.toMatch(/hash|\$2b\$/i);
      expect((await login(username, 'mật khẩu tốt')).status).toBe(200);
      expect((await admin.api.get(`/users/${res.body.data.id}`)).body.data).toEqual(res.body.data);
    }
  });

  it('từ chối dữ liệu sai', async () => {
    const valid = { fullName: 'A', username: 'hop-le', password: PASSWORD, role: 'student' };
    const invalid = [
      { username: undefined },
      { username: 'ab' },
      { username: 'a@b.com' },
      { username: 'có dấu' },
      { email: 'khong-phai-email' },
      { password: 'ngan' },
      { password: 'ă'.repeat(37) },
      { role: 'owner' },
      { fullName: '   ' },
      { fullName: 123 },
      { phone: 'abc' },
    ];
    for (const change of invalid) {
      const res = await admin.api.post('/users', { ...valid, ...change });
      expect([change, res.status, res.body.error?.code]).toEqual([change, 400, 'VALIDATION_ERROR']);
      expect(res.body.error.details[0].field).toBeTruthy();
    }
  });

  it('trùng email hoặc username trả 409, kể cả khác hoa thường', async () => {
    const user = await createUser('student', { email: 'trung@example.com' });
    const base = { fullName: 'B', password: PASSWORD, role: 'student' };
    const byName = await admin.api.post('/users', { ...base, username: user.username.toUpperCase() });
    const byEmail = await admin.api.post('/users', { ...base, email: 'TRUNG@example.com' });
    expect([byName.status, byName.body.error.details[0].field]).toEqual([409, 'username']);
    expect([byEmail.status, byEmail.body.error.details[0].field]).toEqual([409, 'email']);
  });

  it('sửa từng phần, không cho xóa cả email lẫn username', async () => {
    const user = await createUser('student', { email: 'sua@example.com', phone: '0901234567' });
    const res = await admin.api.patch(`/users/${user.id}`, { username: null, fullName: 'Tên Mới' });
    expect(res.body.data).toMatchObject({ username: null, email: 'sua@example.com', phone: '0901234567', fullName: 'Tên Mới' });
    expect((await admin.api.patch(`/users/${user.id}`, { email: '' })).status).toBe(400);
    expect((await user.api.get('/me')).status).toBe(200);
  });
});

describe('tìm, lọc, sắp xếp, phân trang', () => {
  it('tìm không phân biệt hoa thường, kể cả tiếng Việt và ký tự đại diện', async () => {
    const user = await createUser('teacher', { fullName: 'Đặng 100% Ưu Tú', email: 'dang_tu@example.com' });
    for (const q of ['ĐẶNG', 'ưu tú', '100%', 'DANG_TU', 'Đặng'.normalize('NFD'), user.username.toUpperCase()]) {
      const res = await admin.api.get('/users').query({ q });
      expect([q, res.body.data.map((item) => item.id)]).toEqual([q, [user.id]]);
    }
    expect((await admin.api.get('/users').query({ q: '%%' })).body.meta.total).toBe(0);
  });

  it('lọc theo vai trò, trạng thái; sắp xếp tiếng Việt; phân trang', async () => {
    const tag = unique('nhom');
    for (const [fullName, status] of [['Đào', 'active'], ['Dung', 'active'], ['Ánh', 'locked'], ['Yến', 'active']]) {
      await createUser('student', { fullName: `${fullName} ${tag}`, status });
    }
    const list = async (query) => (await admin.api.get('/users').query({ q: tag, ...query })).body;
    const names = (body) => body.data.map((item) => item.fullName.split(' ')[0]);
    expect(names(await list({ sort: 'name' }))).toEqual(['Ánh', 'Dung', 'Đào', 'Yến']);
    expect(names(await list({ sort: '-name' }))).toEqual(['Yến', 'Đào', 'Dung', 'Ánh']);
    expect(names(await list({ status: 'locked' }))).toEqual(['Ánh']);
    expect((await list({ role: 'teacher' })).meta.total).toBe(0);
    const page = await list({ sort: 'name', page: 2, pageSize: 3 });
    expect([names(page), page.meta]).toEqual([['Yến'], { page: 2, pageSize: 3, total: 4 }]);
  });

  it('tham số sai trả 400', async () => {
    for (const query of ['page=0', 'pageSize=101', 'page=abc', 'sort=password', 'role=x', 'q=a&q=b']) {
      expect([query, (await admin.api.get(`/users?${query}`)).status]).toEqual([query, 400]);
    }
  });
});

describe('khóa và đặt lại mật khẩu', () => {
  it('khóa hủy mọi phiên ngay, mở khóa thì đăng nhập lại được', async () => {
    const user = await createUser('student');
    const second = client((await login(user.username, PASSWORD)).headers['set-cookie'][0].split(';')[0]);
    expect((await second.get('/me')).status).toBe(200);
    expect((await admin.api.patch(`/users/${user.id}`, { status: 'locked' })).body.data.status).toBe('locked');
    expect([(await user.api.get('/me')).status, (await second.get('/me')).status]).toEqual([401, 401]);
    expect((await login(user.username, PASSWORD)).status).toBe(403);
    await admin.api.patch(`/users/${user.id}`, { status: 'active' });
    expect((await user.api.get('/me')).status).toBe(401);
    expect((await login(user.username, PASSWORD)).status).toBe(200);
  });

  it('đặt lại mật khẩu và đổi vai trò hủy mọi phiên', async () => {
    const user = await createUser('student');
    expect((await admin.api.post(`/users/${user.id}/reset-password`, { password: 'mat-khau-moi' })).status).toBe(204);
    expect((await user.api.get('/me')).status).toBe(401);
    expect((await login(user.username, PASSWORD)).status).toBe(401);
    expect((await login(user.username, 'mat-khau-moi')).status).toBe(200);
    expect((await admin.api.post(`/users/${user.id}/reset-password`, { password: 'x' })).status).toBe(400);

    const other = await createUser('student');
    await admin.api.patch(`/users/${other.id}`, { role: 'student' });
    expect((await other.api.get('/me')).status).toBe(200);
    await admin.api.patch(`/users/${other.id}`, { role: 'teacher' });
    expect((await other.api.get('/me')).status).toBe(401);
  });

  it('không khóa hoặc hạ vai trò Admin đang hoạt động cuối cùng', async () => {
    await createUser('admin', { status: 'locked' });
    for (const change of [{ status: 'locked' }, { role: 'teacher' }]) {
      const res = await admin.api.patch(`/users/${admin.id}`, change);
      expect([res.status, res.body.error.code]).toEqual([409, 'LAST_ADMIN']);
    }
    expect((await admin.api.patch(`/users/${admin.id}`, { fullName: 'Vẫn sửa được' })).status).toBe(200);
  });

  it('hai Admin khóa lẫn nhau cùng lúc vẫn còn một Admin', async () => {
    for (let round = 0; round < 5; round += 1) {
      const other = await createUser('admin');
      const results = await Promise.all([
        admin.api.patch(`/users/${other.id}`, { status: 'locked' }),
        other.api.patch(`/users/${admin.id}`, { status: 'locked' }),
      ]);
      expect(results.filter((res) => res.status === 200)).toHaveLength(1);
      expect(await prisma.user.count({ where: { role: 'admin', status: 'active' } })).toBe(1);
      await prisma.user.update({ where: { id: other.id }, data: { status: 'locked' } });
      await prisma.user.update({ where: { id: admin.id }, data: { status: 'active' } });
      if ((await admin.api.get('/me')).status !== 200) {
        const cookie = (await login(admin.username, PASSWORD)).headers['set-cookie'][0].split(';')[0];
        admin.api = client(cookie);
      }
    }
  });
});
