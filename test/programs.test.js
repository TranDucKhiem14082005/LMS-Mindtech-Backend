import { beforeAll, describe, expect, it } from 'vitest';
import { MISSING_ID, createUser, guest, prisma, resetDatabaseHooks, unique } from './helpers/api.js';

resetDatabaseHooks();
let admin;
beforeAll(async () => {
  admin = await createUser('admin');
});
const result = ({ status, body }) => [status, body.error?.code];
const fieldOf = ({ status, body }) => [status, body.error?.details?.[0].field];
const list = async () => (await admin.api.get('/programs')).body.data;
const add = async (name = unique('CT ')) => (await admin.api.post('/programs', { name })).body.data;
const addCourse = async (data = {}) => (await admin.api.post('/courses', { code: unique('P-'), name: 'Khóa', ...data })).body.data;

describe('chương trình học', () => {
  it('tạo, sửa, chặn trùng tên, xóa', async () => {
    const created = await admin.api.post('/programs', { name: ' Robotics ' });
    expect([created.status, created.body.data]).toEqual([
      201, { id: expect.any(String), name: 'Robotics', description: '', position: expect.any(Number), courseCount: 0 },
    ]);
    const { id } = created.body.data;
    const second = await add('Lập trình');
    expect(second.position).toBe(created.body.data.position + 1);
    for (const res of [await admin.api.post('/programs', { name: 'robotics' }), await admin.api.patch(`/programs/${second.id}`, { name: 'ROBOTICS' })]) {
      expect([...result(res), res.body.error.details]).toEqual([
        409, 'CONFLICT', [{ field: 'name', message: 'Tên chương trình đã tồn tại.' }],
      ]);
    }
    expect((await admin.api.post('/programs', { name: ' ' })).status).toBe(400);
    const updated = await admin.api.patch(`/programs/${id}`, { description: 'Lắp ráp' });
    expect(updated.body.data).toEqual({ ...created.body.data, description: 'Lắp ráp' });

    const course = await addCourse({ programId: id });
    expect((await list()).find((item) => item.id === id).courseCount).toBe(1);
    expect(result(await admin.api.delete(`/programs/${id}`))).toEqual([409, 'IN_USE']);
    await admin.api.patch(`/courses/${course.id}`, { programId: null });
    expect((await admin.api.delete(`/programs/${id}`)).status).toBe(204);
    for (const res of [await admin.api.delete(`/programs/${id}`), await admin.api.patch(`/programs/${id}`, { name: 'x' })]) {
      expect(res.status).toBe(404);
    }
  });

  it('sắp xếp chương trình; thêm song song không trùng vị trí', async () => {
    const added = await Promise.all(Array.from({ length: 5 }, () => add()));
    expect(new Set(added.map(({ position }) => position)).size).toBe(5);
    const reversed = (await list()).map(({ id }) => id).reverse();
    const res = await admin.api.put('/programs/order', { programIds: reversed });
    expect(res.body.data.map(({ id }) => id)).toEqual(reversed);
    expect(await list()).toEqual(res.body.data);
    for (const programIds of [reversed.slice(1), [...reversed.slice(1), reversed[1]], [...reversed, MISSING_ID], ['x']]) {
      expect((await admin.api.put('/programs/order', { programIds })).status).toBe(400);
    }
  });

  it('khóa học sắp theo chương trình rồi thứ tự học, chưa xếp chương trình đứng cuối', async () => {
    const tag = unique('order');
    const [first, second] = [await add(), await add()];
    const course = (name, programId) => addCourse({ name: `${name} ${tag}`, programId, status: 'active', isPublic: true });
    const [loose, b1, a1, a2] = [await course('A'), await course('B', second.id), await course('Z', first.id), await course('Y', first.id)];
    const ids = async (user = admin, path = '/courses') => (await user.get(path).query({ q: tag })).body.data.map(({ id }) => id);
    expect(await ids(admin.api)).toEqual([a1.id, a2.id, b1.id, loose.id]);

    const order = (courseIds) => admin.api.put(`/programs/${first.id}/courses/order`, { courseIds });
    expect((await order([a2.id, a1.id])).status).toBe(204);
    expect(await ids(admin.api)).toEqual([a2.id, a1.id, b1.id, loose.id]);
    expect(await ids(guest, '/public/courses')).toEqual([a2.id, a1.id, b1.id, loose.id]);
    for (const courseIds of [[a1.id], [a1.id, a1.id], [a1.id, b1.id], [a1.id, a2.id, b1.id]]) expect((await order(courseIds)).status).toBe(400);
    expect((await admin.api.put(`/programs/${MISSING_ID}/courses/order`, { courseIds: [] })).status).toBe(404);

    const moved = await admin.api.patch(`/courses/${a2.id}`, { programId: second.id });
    expect(moved.body.data).toMatchObject({ program: { id: second.id, name: second.name }, category: second.name });
    expect(await ids(admin.api)).toEqual([a1.id, b1.id, a2.id, loose.id]);
    const { position } = (await admin.api.patch(`/courses/${b1.id}`, { programId: second.id, name: `B2 ${tag}` })).body.data;
    expect(position).toBe(b1.position);
    expect((await admin.api.get('/courses').query({ q: tag, programId: first.id })).body.data.map(({ id }) => id)).toEqual([a1.id]);
    expect(fieldOf(await admin.api.post('/courses', { code: unique('P-'), name: 'x', programId: MISSING_ID }))).toEqual([400, 'programId']);
  });
});

describe('trình độ, khối lớp và khóa nên học trước', () => {
  it('lọc theo khối lớp', async () => {
    const tag = unique('grade');
    const grades = { 'Lớp 4-6': [4, 6], 'Lớp 6': [6, 6], 'Từ lớp 6': [6, null], 'Đến lớp 5': [null, 5], 'Chưa phân loại': [null, null] };
    for (const [name, [gradeFrom, gradeTo]] of Object.entries(grades)) await addCourse({ name: `${name} ${tag}`, gradeFrom, gradeTo });
    const names = async (grade) =>
      (await admin.api.get('/courses').query({ q: tag, grade, sort: 'name' })).body.data.map(({ name }) => name.replace(` ${tag}`, '')).sort();
    expect(await names(4)).toEqual(['Lớp 4-6', 'Đến lớp 5'].sort());
    expect(await names(6)).toEqual(['Lớp 4-6', 'Lớp 6', 'Từ lớp 6'].sort());
    expect(await names(12)).toEqual(['Từ lớp 6']);
    expect(await names(3)).toEqual(['Đến lớp 5']);
    for (const grade of [0, 13, 'x']) expect((await admin.api.get('/courses').query({ grade })).status).toBe(400);
  });

  it('từ chối khối lớp ngược, xét cả giá trị đang có', async () => {
    expect(fieldOf(await admin.api.post('/courses', { code: unique('P-'), name: 'x', gradeFrom: 6, gradeTo: 5 }))).toEqual([400, 'gradeTo']);
    expect((await admin.api.post('/courses', { code: unique('P-'), name: 'x', gradeFrom: 0 })).status).toBe(400);
    const { id } = await addCourse({ gradeFrom: 6, gradeTo: 7 });
    expect(fieldOf(await admin.api.patch(`/courses/${id}`, { gradeTo: 5 }))).toEqual([400, 'gradeTo']);
    expect(fieldOf(await admin.api.patch(`/courses/${id}`, { gradeFrom: 8 }))).toEqual([400, 'gradeTo']);
    expect((await admin.api.patch(`/courses/${id}`, { gradeFrom: 8, gradeTo: null })).body.data).toMatchObject({ gradeFrom: 8, gradeTo: null });
  });

  it('khóa nên học trước không được nối vòng, bị xóa thì tự bỏ', async () => {
    const a = await addCourse();
    const b = await addCourse({ previousId: a.id });
    const c = await addCourse({ previousId: b.id });
    expect(b.previous).toEqual({ id: a.id, code: a.code, name: a.name });
    const link = (id, previousId) => admin.api.patch(`/courses/${id}`, { previousId });
    for (const previousId of [a.id, b.id, c.id, MISSING_ID]) expect(fieldOf(await link(a.id, previousId))).toEqual([400, 'previousId']);
    expect((await link(c.id, a.id)).body.data.previousId).toBe(a.id);
    expect((await admin.api.delete(`/courses/${a.id}`)).status).toBe(204);
    expect(await prisma.course.findMany({ where: { id: { in: [b.id, c.id] } }, select: { previousId: true } })).toEqual([
      { previousId: null }, { previousId: null },
    ]);
  });
});
