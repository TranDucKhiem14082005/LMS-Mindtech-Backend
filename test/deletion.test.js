import { beforeAll, describe, expect, it } from 'vitest';
import {
  MISSING_ID, assign, createCourse, createLesson, createQuestion, createUser, enroll, opened, prisma, resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();

let admin, teacher, student;
beforeAll(async () => {
  [admin, teacher, student] = await Promise.all([createUser('admin'), createUser('teacher'), createUser('student')]);
});
const result = ({ status, body }) => [status, body.error?.code];

it('chỉ Admin được xóa', async () => {
  const course = await createCourse();
  const lesson = await createLesson(course);
  await assign(course, teacher);
  const enrollment = await enroll(course, student, 'pending');
  const request = await prisma.consultationRequest.create({ data: { parentName: 'A', studentName: 'B', phone: '0901234567' } });
  const paths = [
    `/users/${student.id}`, `/users/${student.id}/avatar`, `/courses/${course.id}`, `/courses/${course.id}/thumbnail`,
    `/lessons/${lesson.id}`, `/enrollments/${enrollment.id}`, `/consultation-requests/${request.id}`,
  ];
  for (const path of paths) {
    for (const user of [teacher, student]) expect([path, ...result(await user.api.delete(path))]).toEqual([path, 403, 'FORBIDDEN']);
  }
  expect((await admin.api.delete(`/consultation-requests/${request.id}`)).status).toBe(204);
  for (const kind of ['users', 'courses', 'lessons', 'enrollments', 'consultation-requests']) {
    expect((await admin.api.delete(`/${kind}/${MISSING_ID}`)).status).toBe(404);
  }
});

describe('tài khoản', () => {
  it('xóa được tài khoản chưa có dữ liệu, phiên của họ mất theo', async () => {
    const user = await createUser('student');
    expect((await admin.api.delete(`/users/${user.id}`)).status).toBe(204);
    expect((await user.api.get('/me')).status).toBe(401);
  });

  it('giữ tài khoản đã có đăng ký hoặc phân công', async () => {
    const course = await createCourse();
    const [learner, instructor] = await Promise.all([createUser('student'), createUser('teacher')]);
    await Promise.all([enroll(course, learner), assign(course, instructor)]);
    for (const user of [learner, instructor]) {
      expect(result(await admin.api.delete(`/users/${user.id}`))).toEqual([409, 'IN_USE']);
      expect((await user.api.get('/me')).status).toBe(200);
    }
  });

  it('không tự xóa mình; hai Admin xóa nhau cùng lúc vẫn còn một', async () => {
    expect(result(await admin.api.delete(`/users/${admin.id}`))).toEqual([409, 'SELF_DELETE']);
    await prisma.user.updateMany({ where: { role: 'admin', id: { not: admin.id } }, data: { status: 'locked' } });
    const second = await createUser('admin');
    await Promise.all([admin.api.delete(`/users/${second.id}`), second.api.delete(`/users/${admin.id}`)]);
    expect(await prisma.user.count({ where: { role: 'admin', status: 'active' } })).toBe(1);
    admin = await createUser('admin');
  });
});

describe('khóa học, bài học, đăng ký', () => {
  it('xóa khóa chưa có học sinh cùng bài, câu hỏi, phân công', async () => {
    const course = await createCourse();
    const lesson = await createLesson(course, 1, opened);
    await Promise.all([createQuestion(lesson), assign(course, teacher)]);
    expect((await admin.api.delete(`/courses/${course.id}`)).status).toBe(204);
    expect(await prisma.lesson.count({ where: { courseId: course.id } })).toBe(0);
  });

  it('giữ khóa đã có đăng ký', async () => {
    const course = await createCourse();
    await createLesson(course);
    await enroll(course, student, 'cancelled');
    expect(result(await admin.api.delete(`/courses/${course.id}`))).toEqual([409, 'IN_USE']);
    expect(await prisma.lesson.count({ where: { courseId: course.id } })).toBe(1);
  });

  it('xóa bài thì dồn thứ tự; bài đã có người xem thì giữ', async () => {
    const course = await createCourse();
    const lessons = await Promise.all([1, 2, 3, 4].map((position) => createLesson(course, position)));
    expect((await admin.api.delete(`/lessons/${lessons[1].id}`)).status).toBe(204);
    const rest = (await admin.api.get(`/courses/${course.id}/lessons`)).body.data;
    expect(rest.map(({ title, position }) => [title, position])).toEqual([['Bài 1', 1], ['Bài 3', 2], ['Bài 4', 3]]);

    await prisma.lessonProgress.create({ data: { lessonId: lessons[0].id, userId: student.id, firstViewedAt: new Date() } });
    expect(result(await admin.api.delete(`/lessons/${lessons[0].id}`))).toEqual([409, 'IN_USE']);
  });

  it('chỉ xóa đăng ký chưa từng được cấp quyền', async () => {
    const [first, second] = await Promise.all([createCourse(), createCourse()]);
    const pending = await enroll(first, student, 'pending');
    const granted = await enroll(second, student);
    expect((await admin.api.delete(`/enrollments/${pending.id}`)).status).toBe(204);
    await admin.api.patch(`/enrollments/${granted.id}`, { status: 'revoked' });
    expect(result(await admin.api.delete(`/enrollments/${granted.id}`))).toEqual([409, 'IN_USE']);
  });
});

it('Admin thêm, sửa đăng ký học thử; đổi tên và sắp xếp tệp bài học', async () => {
  const body = { parentName: 'Chị Lan', studentName: 'Bé An', phone: '0901234567', note: 'Gọi tới' };
  const created = await admin.api.post('/consultation-requests', body);
  expect([created.status, created.body.data.status]).toEqual([201, 'new']);
  const edited = await admin.api.patch(`/consultation-requests/${created.body.data.id}`, { studentName: 'Bé Bình' });
  expect(edited.body.data).toMatchObject({ ...body, studentName: 'Bé Bình' });
  expect((await admin.api.post('/consultation-requests', { ...body, courseId: MISSING_ID })).status).toBe(400);
  expect((await student.api.post('/consultation-requests', body)).status).toBe(403);

  const lesson = await createLesson(await createCourse());
  const link = { type: 'video_link', externalUrl: 'https://vimeo.com/1', name: 'Cũ' };
  const { id } = (await admin.api.post(`/lessons/${lesson.id}/assets`, link)).body.data;
  const next = { name: 'Mới', externalUrl: 'https://vimeo.com/2' };
  expect((await admin.api.patch(`/assets/${id}`, next)).body.data).toMatchObject(next);
  expect((await admin.api.patch(`/assets/${id}`, { externalUrl: 'http://vimeo.com/2' })).status).toBe(400);
  expect((await student.api.patch(`/assets/${id}`, next)).status).toBe(403);

  const second = (await admin.api.post(`/lessons/${lesson.id}/assets`, link)).body.data.id;
  const order = (user, assetIds) => user.api.put(`/lessons/${lesson.id}/assets/order`, { assetIds });
  expect((await order(student, [second, id])).status).toBe(403);
  expect((await order(admin, [second])).status).toBe(400);
  expect((await order(admin, [second, id])).status).toBe(204);
  const { assets } = (await admin.api.get(`/lessons/${lesson.id}`)).body.data;
  expect(assets.map((asset) => asset.id)).toEqual([second, id]);
});
