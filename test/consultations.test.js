import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MISSING_ID, createCourse, createUser, guest, prisma, redis, resetDatabaseHooks } from './helpers/api.js';

resetDatabaseHooks();
const PUBLIC = '/public/consultation-requests';
const ADMIN = '/consultation-requests';
const valid = { parentName: 'Phụ huynh A', studentName: 'Bé B', phone: '0384 172 272' };
let admin;
beforeAll(async () => {
  admin = await createUser('admin');
});
beforeEach(async () => {
  await prisma.consultationRequest.deleteMany();
  await redis.flushdb();
});

describe('đăng ký học thử', () => {
  it('khách gửi được, không lộ dữ liệu, Admin thấy đủ thông tin', async () => {
    const course = await createCourse({ isPublic: true });
    const res = await guest.post(PUBLIC, { ...valid, email: ' PH@Example.com ', message: 'Thích robot', courseId: course.id, status: 'closed', note: 'x' });
    expect([res.status, res.body]).toEqual([201, { data: { received: true } }]);
    const { body } = await admin.api.get(ADMIN);
    expect(body.meta.total).toBe(1);
    expect(body.data[0]).toMatchObject({ ...valid, email: 'ph@example.com', message: 'Thích robot', status: 'new', note: '', course: { id: course.id } });
  });

  it('chỉ cần ba trường bắt buộc, báo lỗi đúng trường', async () => {
    expect((await guest.post(PUBLIC, { ...valid, email: '', courseId: '' })).status).toBe(201);
    const res = await guest.post(PUBLIC, { parentName: ' ', studentName: 'B', phone: '12ab', email: 'sai' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map(({ field }) => field).sort()).toEqual(['email', 'parentName', 'phone']);
    const hidden = await createCourse({ isPublic: false });
    expect((await guest.post(PUBLIC, { ...valid, courseId: hidden.id })).status).toBe(400);
    expect(await prisma.consultationRequest.count()).toBe(1);
  });

  it('bot điền ô ẩn thì không lưu; gửi dồn dập bị giới hạn', async () => {
    expect((await guest.post(PUBLIC, { ...valid, website: 'http://spam' })).status).toBe(201);
    expect(await prisma.consultationRequest.count()).toBe(0);
    for (let index = 0; index < 5; index += 1) expect((await guest.post(PUBLIC, valid)).status).toBe(201);
    const res = await guest.post(PUBLIC, valid);
    expect([res.status, res.body.error.code]).toEqual([429, 'RATE_LIMITED']);
    expect(res.headers['retry-after']).toBeDefined();
  });

  it('chỉ Admin xem và cập nhật được', async () => {
    const item = await prisma.consultationRequest.create({ data: valid });
    expect((await guest.get(ADMIN)).status).toBe(401);
    for (const role of ['teacher', 'student']) {
      const user = await createUser(role);
      expect((await user.api.get(ADMIN)).status).toBe(403);
      expect((await user.api.patch(`${ADMIN}/${item.id}`, { status: 'closed' })).status).toBe(403);
    }
    const res = await admin.api.patch(`${ADMIN}/${item.id}`, { status: 'contacted', note: 'Hẹn thứ 7' });
    expect(res.body.data).toMatchObject({ status: 'contacted', note: 'Hẹn thứ 7', phone: valid.phone });
    expect((await admin.api.patch(`${ADMIN}/${item.id}`, { status: 'sai' })).status).toBe(400);
    expect((await admin.api.patch(`${ADMIN}/${item.id}`, { phone: '000' })).status).toBe(400);
    expect((await admin.api.patch(`${ADMIN}/${MISSING_ID}`, { status: 'closed' })).status).toBe(404);
  });

  it('lọc theo trạng thái và tìm theo tên, số điện thoại', async () => {
    await prisma.consultationRequest.createMany({ data: [valid, { ...valid, parentName: 'Cô Lan', phone: '0900000001', status: 'closed' }] });
    const names = async (query) => (await admin.api.get(`${ADMIN}?${query}`)).body.data.map(({ parentName }) => parentName);
    expect(await names('status=closed')).toEqual(['Cô Lan']);
    expect(await names('q=0900')).toEqual(['Cô Lan']);
    expect(await names('q=b%C3%A9&status=new')).toEqual(['Phụ huynh A']);
  });
});
