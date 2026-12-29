import { beforeAll, describe, expect, it } from 'vitest';
import {
  MISSING_ID, answersFor, assign, createCourse, createLesson, createQuestion, createUser, enroll, opened, prisma, resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();
let admin;
beforeAll(async () => {
  admin = await createUser('admin');
});

describe('phân công giáo viên', () => {
  it('phân công, xem danh sách, thu hồi và phân công lại', async () => {
    const course = await createCourse();
    const teacher = await createUser('teacher');
    const path = `/courses/${course.id}/teachers`;
    const res = await admin.api.post(path, { teacherId: teacher.id });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      teacher: { id: teacher.id, fullName: teacher.fullName, email: null, username: teacher.username },
      grantedAt: expect.any(String),
      canManageQuestions: false,
    });
    expect((await admin.api.get(path)).body.data).toEqual([res.body.data]);
    expect((await teacher.api.get(`/courses/${course.id}`)).status).toBe(200);
    expect((await admin.api.post(path, { teacherId: teacher.id })).status).toBe(409);

    expect((await admin.api.delete(`${path}/${teacher.id}`)).status).toBe(204);
    expect((await teacher.api.get(`/courses/${course.id}`)).status).toBe(403);
    expect((await teacher.api.get('/courses')).body.data).toEqual([]);
    expect((await admin.api.get(path)).body.data).toEqual([]);
    expect((await admin.api.delete(`${path}/${teacher.id}`)).status).toBe(404);

    expect((await admin.api.post(path, { teacherId: teacher.id })).status).toBe(201);
    expect(await prisma.courseTeacher.count({ where: { courseId: course.id } })).toBe(2);
  });

  it('chỉ nhận giáo viên đang hoạt động, phân công song song chỉ tạo một bản ghi', async () => {
    const course = await createCourse();
    const path = `/courses/${course.id}/teachers`;
    const student = await createUser('student');
    const locked = await createUser('teacher', { status: 'locked' });
    for (const user of [student, locked, admin]) {
      expect((await admin.api.post(path, { teacherId: user.id })).status).toBe(400);
    }
    expect((await admin.api.post(path, { teacherId: MISSING_ID })).status).toBe(404);
    const teacher = await createUser('teacher');
    const results = await Promise.all(Array.from({ length: 5 }, () => admin.api.post(path, { teacherId: teacher.id })));
    expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409, 409, 409]);
  });
});

describe('đăng ký', () => {
  const STATUSES = ['pending', 'confirmed', 'granted', 'rejected', 'cancelled', 'revoked'];
  const ALLOWED = {
    pending: ['confirmed', 'granted', 'rejected', 'cancelled'],
    confirmed: ['granted', 'cancelled'],
    granted: ['revoked'],
    revoked: ['granted'],
    rejected: ['pending'],
    cancelled: ['pending'],
  };

  it.each(STATUSES)('chuyển trạng thái từ %s', async (from) => {
    const [course, student] = [await createCourse(), await createUser('student')];
    const enrollment = await enroll(course, student, from);
    for (const to of STATUSES) {
      await prisma.enrollment.update({ where: { id: enrollment.id }, data: { status: from } });
      const res = await admin.api.patch(`/enrollments/${enrollment.id}`, { status: to });
      const isAllowed = ALLOWED[from].includes(to);
      expect([to, res.status, res.body.error?.code]).toEqual([
        to, isAllowed ? 200 : 409, isAllowed ? undefined : 'INVALID_TRANSITION',
      ]);
    }
  });

  it('ghi nhận đăng ký không đồng nghĩa có quyền; cấp quyền lưu người và thời điểm', async () => {
    const [course, student] = [await createCourse(), await createUser('student')];
    const body = { studentId: student.id, courseId: course.id };
    const created = await admin.api.post('/enrollments', body);
    expect([created.status, created.body.data.status, created.body.data.grantedAt]).toEqual([201, 'pending', null]);
    expect((await student.api.get(`/courses/${course.id}`)).status).toBe(403);
    expect((await admin.api.post('/enrollments', body)).status).toBe(409);

    const granted = await admin.api.patch(`/enrollments/${created.body.data.id}`, { status: 'granted' });
    expect(granted.body.data.grantedAt).toEqual(expect.any(String));
    expect((await prisma.enrollment.findUnique({ where: { id: created.body.data.id } })).grantedById).toBe(admin.id);
    expect((await student.api.get(`/courses/${course.id}`)).status).toBe(200);
  });

  it('chỉ đăng ký cho học sinh và khóa có thật', async () => {
    const [course, teacher, student] = [await createCourse(), await createUser('teacher'), await createUser('student')];
    const post = (body) => admin.api.post('/enrollments', body);
    expect((await post({ studentId: teacher.id, courseId: course.id })).status).toBe(400);
    expect((await post({ studentId: MISSING_ID, courseId: course.id })).status).toBe(404);
    expect((await post({ studentId: student.id, courseId: MISSING_ID })).status).toBe(404);
    expect((await post({ studentId: 'abc' })).body.error.details.map((item) => item.field)).toEqual(['studentId', 'courseId']);
  });

  it('thu hồi rồi cấp lại vẫn còn tiến trình cũ', async () => {
    const [course, student] = [await createCourse(), await createUser('student')];
    const lesson = await createLesson(course, 1, opened);
    const question = await createQuestion(lesson);
    const enrollment = await enroll(course, student);
    await student.api.get(`/lessons/${lesson.id}`);
    expect((await student.api.post(`/lessons/${lesson.id}/attempts`, answersFor([question]))).status).toBe(201);
    const progress = async () => (await student.api.get(`/courses/${course.id}/progress`)).body.data;
    const before = await progress();

    await admin.api.patch(`/enrollments/${enrollment.id}`, { status: 'revoked' });
    expect((await student.api.get(`/courses/${course.id}/progress`)).status).toBe(403);
    const kept = await admin.api.get(`/courses/${course.id}/progress`).query({ studentId: student.id });
    expect(kept.body.data).toEqual(before);

    const regranted = await admin.api.patch(`/enrollments/${enrollment.id}`, { status: 'granted' });
    expect(regranted.body.data.revokedAt).toBeNull();
    expect(await progress()).toEqual(before);
    expect(before.summary.completionPercent).toBe(100);
  });

  it('tìm và lọc danh sách đăng ký', async () => {
    const [a, b] = [await createCourse(), await createCourse()];
    const student = await createUser('student', { fullName: 'Trương Bảo Ngọc' });
    const other = await createUser('student');
    await enroll(a, student, 'pending');
    await enroll(b, student);
    await enroll(a, other);
    const total = async (query) => (await admin.api.get('/enrollments').query(query)).body.meta.total;
    expect(await total({ q: 'BẢO NGỌC' })).toBe(2);
    expect(await total({ courseId: a.id })).toBe(2);
    expect(await total({ courseId: a.id, status: 'pending' })).toBe(1);
    expect(await total({ studentId: student.id, status: 'granted' })).toBe(1);
    expect((await admin.api.get('/enrollments?sort=name')).status).toBe(400);
    const { data } = (await admin.api.get('/enrollments').query({ studentId: student.id, sort: 'createdAt' })).body;
    expect(data.map((item) => item.course.id)).toEqual([a.id, b.id]);
  });
});

describe('mở bài', () => {
  it('mở cho mọi học sinh đang có quyền, kể cả người được cấp sau; mở lại không ghi đè', async () => {
    const course = await createCourse();
    const [first, second] = [await createLesson(course, 1), await createLesson(course, 2)];
    const [teacher, colleague, outsider] = [await createUser('teacher'), await createUser('teacher'), await createUser('teacher')];
    await Promise.all([assign(course, teacher), assign(course, colleague), assign(await createCourse(), outsider)]);
    const [early, late] = [await createUser('student'), await createUser('student')];
    await enroll(course, early);
    const path = `/lessons/${first.id}`;

    expect((await early.api.get(path)).body.error.code).toBe('LESSON_NOT_OPEN');
    expect((await outsider.api.post(`${path}/open`)).status).toBe(403);
    const res = await teacher.api.post(`${path}/open`);
    expect([res.status, res.body.data.isOpen, res.body.data.openedBy.id]).toEqual([200, true, teacher.id]);
    expect(Date.now() - new Date(res.body.data.openedAt)).toBeLessThan(5000);
    expect((await early.api.get(path)).status).toBe(200);

    const again = await colleague.api.post(`${path}/open`);
    expect([again.status, again.body.data]).toEqual([200, res.body.data]);
    expect((await late.api.get(path)).status).toBe(403);
    await enroll(course, late);
    expect((await late.api.get(path)).status).toBe(200);
    expect((await late.api.get(`/lessons/${second.id}`)).body.error.code).toBe('LESSON_NOT_OPEN');
  });

  it('hai giáo viên mở cùng lúc: chỉ một người được ghi nhận', async () => {
    const course = await createCourse();
    const lesson = await createLesson(course, 1);
    const teachers = [await createUser('teacher'), await createUser('teacher')];
    for (const teacher of teachers) await assign(course, teacher);
    const results = await Promise.all([...teachers, ...teachers].map((teacher) => teacher.api.post(`/lessons/${lesson.id}/open`)));
    expect(new Set(results.map((res) => `${res.status}|${res.body.data.openedAt}|${res.body.data.openedBy.id}`)).size).toBe(1);
  });

  it('không mở được bài đang ẩn', async () => {
    const course = await createCourse();
    const lesson = await createLesson(course, 1, { isActive: false });
    const teacher = await createUser('teacher');
    await assign(course, teacher);
    expect((await teacher.api.post(`/lessons/${lesson.id}/open`)).status).toBe(403);
    expect((await prisma.lesson.findUnique({ where: { id: lesson.id } })).openedAt).toBeNull();
  });
});
