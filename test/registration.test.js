import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MISSING_ID, PASSWORD, createCourse, createUser, guest, prisma, redis, resetDatabaseHooks, unique } from './helpers/api.js';

resetDatabaseHooks();
let admin;
beforeAll(async () => {
  admin = await createUser('admin');
});
beforeEach(() => redis.flushdb());

describe('tự đăng ký tài khoản', () => {
  const register = (data = {}) => guest.post('/auth/register', { fullName: 'Bé Na', username: unique('na'), password: PASSWORD, ...data });
  const login = (identifier, password = PASSWORD) => guest.post('/auth/login', { identifier, password });
  const result = ({ status, body }) => [status, body.error?.code];

  it('đăng ký xong đăng nhập được ngay với vai trò học sinh, chưa vào được khóa nào', async () => {
    const username = unique('na');
    const course = await createCourse();
    const res = await register({ username, role: 'admin', status: 'locked' });
    expect([res.status, res.body, res.headers['set-cookie']]).toEqual([201, { data: { received: true } }, undefined]);
    expect(result(await login(username, 'sai-mat-khau'))).toEqual([401, 'INVALID_CREDENTIALS']);
    const session = await login(username);
    expect([session.status, session.body.data.role]).toEqual([200, 'student']);

    const get = (path) => guest.get(path).set('Cookie', session.headers['set-cookie'][0].split(';')[0]);
    expect((await get('/courses')).body.data).toEqual([]);
    expect((await get(`/courses/${course.id}`)).status).toBe(403);
    expect((await get('/users')).status).toBe(403);
  });

  it('Admin khóa được tài khoản tự đăng ký; không còn trạng thái chờ duyệt', async () => {
    const username = unique('na');
    await register({ username });
    const { id, status } = await prisma.user.findUnique({ where: { username } });
    expect(status).toBe('active');
    expect((await admin.api.patch(`/users/${id}`, { status: 'locked' })).status).toBe(200);
    expect(result(await login(username))).toEqual([403, 'ACCOUNT_LOCKED']);
    expect((await admin.api.patch(`/users/${id}`, { status: 'pending' })).status).toBe(400);
    expect((await admin.api.get('/users').query({ status: 'pending' })).status).toBe(400);
  });

  it('Admin xóa được; báo trùng và dữ liệu sai', async () => {
    const username = unique('na');
    await register({ username });
    expect((await register({ username })).status).toBe(409);
    expect((await register({ username: '', email: '' })).status).toBe(400);
    expect((await register({ password: 'ngan' })).status).toBe(400);
    const { id } = await prisma.user.findUnique({ where: { username } });
    expect((await admin.api.delete(`/users/${id}`)).status).toBe(204);
    expect((await login(username)).status).toBe(401);
  });

  it('quá 5 lần trong 10 phút thì bị chặn', async () => {
    for (let index = 0; index < 5; index += 1) expect((await register()).status).toBe(201);
    const res = await register();
    expect(result(res)).toEqual([429, 'RATE_LIMITED']);
    expect(res.headers['retry-after']).toBeDefined();
  });
});

describe('học sinh gửi yêu cầu đăng ký khóa học', () => {
  const request = (user, courseId) => user.api.post('/me/enrollments', { courseId });

  it('chỉ khóa đang hoạt động và công khai, không cấp quyền, không gửi trùng', async () => {
    const student = await createUser('student');
    const course = await createCourse({ isPublic: true });
    const hidden = [await createCourse(), await createCourse({ isPublic: true, status: 'inactive' }), { id: MISSING_ID }];
    for (const { id } of hidden) expect((await request(student, id)).status).toBe(404);
    const res = await request(student, course.id);
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      id: expect.any(String), status: 'pending', course: { id: course.id, code: course.code, name: course.name },
      class: null, transferredTo: null, createdAt: expect.any(String), updatedAt: expect.any(String),
    });
    expect((await student.api.get(`/courses/${course.id}`)).status).toBe(403);
    expect((await student.api.get('/me/enrollments')).body.data).toEqual([res.body.data]);

    const { id } = res.body.data;
    for (const status of ['confirmed', 'granted', 'revoked', 'pending']) {
      await prisma.enrollment.update({ where: { id }, data: { status } });
      expect([status, (await request(student, course.id)).status]).toEqual([status, 409]);
    }
    for (const status of ['rejected', 'cancelled']) {
      await admin.api.patch(`/enrollments/${id}`, { status });
      const again = await request(student, course.id);
      expect([again.status, again.body.data.id, again.body.data.status]).toEqual([201, id, 'pending']);
    }
  });

  it('gửi song song chỉ tạo một yêu cầu; chỉ dành cho học sinh', async () => {
    const [student, course] = [await createUser('student'), await createCourse({ isPublic: true })];
    const results = await Promise.all(Array.from({ length: 5 }, () => request(student, course.id)));
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409]);
    for (const user of [admin, await createUser('teacher')]) {
      expect([(await request(user, course.id)).status, (await user.api.get('/me/enrollments')).status]).toEqual([403, 403]);
    }
    expect((await guest.get('/me/enrollments')).status).toBe(401);
  });
});
