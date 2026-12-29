import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MISSING_ID, answersFor, createClass, createCourse, createLesson, createQuestion, createUser, defaultClass, enroll, openFor, opened,
  prisma, resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();
let admin, student, from, to;
beforeAll(async () => {
  admin = await createUser('admin');
});
beforeEach(async () => {
  [student, from, to] = [await createUser('student'), await createCourse(), await createCourse()];
});
const result = ({ status, body }) => [status, body.error?.code];
const fieldOf = ({ status, body }) => [status, body.error?.details?.[0].field];
const patch = (id, body) => admin.api.patch(`/enrollments/${id}`, body);
const transfer = (id, body) => admin.api.post(`/enrollments/${id}/transfer`, body);
const find = (course, user = student) =>
  prisma.enrollment.findUnique({ where: { studentId_courseId: { studentId: user.id, courseId: course.id } } });
const listed = async (query) => (await admin.api.get('/enrollments').query(query)).body.data;
const ref = ({ id, code, name }) => ({ id, code, name });

const study = async (course) => {
  const lesson = await createLesson(course, 1, opened);
  const question = await createQuestion(lesson);
  await student.api.get(`/lessons/${lesson.id}`);
  expect((await student.api.post(`/lessons/${lesson.id}/attempts`, answersFor([question]))).status).toBe(201);
  return lesson;
};
const progress = async (course) =>
  (await admin.api.get(`/courses/${course.id}/progress`).query({ studentId: student.id })).body.data;

describe('cấp quyền và xếp lớp', () => {
  it('cấp quyền kèm lớp là vào học được ngay', async () => {
    const lesson = await createLesson(to, 1, opened);
    const { id: classId, name, status } = await defaultClass(to);
    const { id } = await enroll(to, student, 'pending');
    const res = await patch(id, { status: 'granted', classId });
    expect(res.body.data).toMatchObject({ status: 'granted', class: { id: classId, name, status }, transferredTo: null });
    expect((await student.api.get(`/lessons/${lesson.id}`)).status).toBe(200);
  });

  it('từ chối lớp của khóa khác, lớp đã kết thúc hoặc xếp lớp khi chưa cấp quyền', async () => {
    const [foreign, finished, valid] = [await createClass(from), await createClass(to, { status: 'finished' }), await createClass(to)];
    const { id } = await enroll(to, student, 'pending');
    const other = await createUser('student');
    const learning = await enroll(to, other);
    for (const classId of [foreign.id, finished.id, MISSING_ID]) {
      expect(fieldOf(await patch(id, { status: 'granted', classId }))).toEqual([400, 'classId']);
      expect(fieldOf(await patch(learning.id, { classId }))).toEqual([400, 'classId']);
      const body = { studentId: (await createUser('student')).id, courseId: to.id, grant: true, classId };
      expect(fieldOf(await admin.api.post('/enrollments', body))).toEqual([400, 'classId']);
      expect(await prisma.enrollment.count({ where: { studentId: body.studentId } })).toBe(0);
    }
    expect(fieldOf(await patch(id, { status: 'confirmed', classId: valid.id }))).toEqual([400, 'classId']);
    expect(result(await patch(id, { classId: valid.id }))).toEqual([409, 'INVALID_TRANSITION']);
    expect((await patch(id, {})).status).toBe(400);
    expect(await find(to)).toMatchObject({ status: 'pending', classId: null });
  });

  it('đổi lớp, bỏ lớp giữ nguyên tiến trình; thu hồi rồi cấp lại vẫn ở lớp cũ', async () => {
    const { id } = await enroll(to, student);
    const lesson = await study(to);
    const next = await createClass(to);
    const { lessons } = await progress(to);

    expect((await patch(id, { classId: next.id })).body.data.class.id).toBe(next.id);
    expect(result(await student.api.get(`/lessons/${lesson.id}`))).toEqual([403, 'LESSON_NOT_OPEN']);
    expect((await progress(to)).lessons).toEqual([{ ...lessons[0], isOpen: false }]);
    await openFor(next, lesson);
    expect((await progress(to)).lessons).toEqual(lessons);

    await patch(id, { status: 'revoked' });
    expect((await patch(id, { status: 'granted' })).body.data.class.id).toBe(next.id);
    expect((await patch(id, { classId: null })).body.data.class).toBeNull();
    expect((await student.api.get(`/courses/${to.id}`)).status).toBe(200);
    expect((await progress(to)).summary).toMatchObject({ openedLessons: 0, completedLessons: 1 });
  });

  it('bổ sung khóa: cấp quyền ngay, dùng lại đăng ký cũ, đang học thì 409', async () => {
    await enroll(from, student);
    const { id: classId } = await createClass(to);
    const body = { studentId: student.id, courseId: to.id, grant: true, classId };
    const created = await admin.api.post('/enrollments', body);
    expect([created.status, created.body.data]).toMatchObject([201, { status: 'granted', class: { id: classId }, course: ref(to) }]);
    expect((await find(to)).grantedById).toBe(admin.id);
    expect((await student.api.get('/courses')).body.meta.total).toBe(2);
    expect(result(await admin.api.post('/enrollments', body))).toEqual([409, 'CONFLICT']);

    const { id } = created.body.data;
    for (const status of ['pending', 'confirmed', 'rejected', 'cancelled', 'revoked']) {
      await prisma.enrollment.update({ where: { id }, data: { status } });
      const again = await admin.api.post('/enrollments', body);
      expect([status, again.status, again.body.data?.id, again.body.data?.status]).toEqual([status, 201, id, 'granted']);
    }
    expect(fieldOf(await admin.api.post('/enrollments', { ...body, grant: false }))).toEqual([400, 'classId']);
  });

  it('cấp quyền song song chỉ thành công một lần', async () => {
    const body = { studentId: student.id, courseId: to.id, grant: true };
    const results = await Promise.all(Array.from({ length: 5 }, () => admin.api.post('/enrollments', body)));
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect((await student.api.get('/notifications')).body.meta.total).toBe(1);
  });

  it('lọc theo lớp và chưa xếp lớp', async () => {
    const [placed, waiting] = [await createUser('student'), await createUser('student')];
    const { classId } = await enroll(to, placed);
    await enroll(to, waiting, 'pending');
    await admin.api.post('/enrollments', { studentId: student.id, courseId: to.id, grant: true });
    const ids = async (query) => (await listed({ courseId: to.id, ...query })).map((item) => item.student.id);
    expect(await ids({ unassigned: 'true' })).toEqual([student.id]);
    expect(await ids({ classId })).toEqual([placed.id]);
    expect((await admin.api.get('/dashboard')).body.data.todo.unassignedStudents).toBeGreaterThan(0);
  });
});

describe('chuyển khóa', () => {
  it('vào lại khóa cũ: không gửi lớp thì giữ lớp cũ, gửi null thì bỏ lớp', async () => {
    const { id: classId } = await createClass(to);
    const body = { studentId: student.id, courseId: to.id, grant: true };
    const { id } = (await admin.api.post('/enrollments', { ...body, classId })).body.data;
    await patch(id, { status: 'revoked' });
    expect((await admin.api.post('/enrollments', body)).body.data.class.id).toBe(classId);
    await patch(id, { status: 'revoked' });
    expect((await admin.api.post('/enrollments', { ...body, classId: null })).body.data).toMatchObject({ id, status: 'granted', class: null });
    await patch(id, { classId });
    await patch(id, { status: 'revoked' });
    const source = await enroll(from, student);
    const res = await transfer(source.id, { courseId: to.id, classId: null });
    expect(res.body.data).toMatchObject({ id, status: 'granted', class: null });
  });

  it('đang học: dừng khóa cũ, giữ kết quả, vào khóa mới ngay; chuyển quay lại được', async () => {
    const source = await enroll(from, student);
    const lesson = await study(from);
    const before = await progress(from);
    const { id: classId } = await createClass(to);

    const res = await transfer(source.id, { courseId: to.id, classId });
    expect([res.status, res.body.data]).toMatchObject([200, { status: 'granted', course: ref(to), class: { id: classId }, transferredTo: null }]);
    const [stopped] = await listed({ studentId: student.id, courseId: from.id });
    expect(stopped).toMatchObject({ id: source.id, status: 'revoked', transferredTo: ref(to), revokedAt: expect.any(String) });
    expect((await student.api.get('/courses')).body.data.map(({ id }) => id)).toEqual([to.id]);
    expect(result(await student.api.get(`/lessons/${lesson.id}`))).toEqual([403, 'FORBIDDEN']);
    expect(await progress(from)).toEqual(before);
    const own = (await student.api.get('/me/enrollments')).body.data;
    expect(own.find((item) => item.course.id === from.id)).toMatchObject({ status: 'revoked', transferredTo: ref(to) });
    const audit = (await admin.api.get('/audit-logs').query({ q: student.fullName })).body.data.filter(({ target }) => target.id === student.id);
    expect(audit.map(({ action, course }) => [action, course.id])).toEqual([
      ['enrollment_granted', to.id], ['enrollment_revoked', from.id],
    ]);

    const back = await transfer(res.body.data.id, { courseId: from.id });
    expect(back.body.data).toMatchObject({ id: source.id, status: 'granted', transferredTo: null, revokedAt: null });
    expect(await find(to)).toMatchObject({ status: 'revoked', transferredToId: source.id });
    expect((await student.api.get(`/lessons/${lesson.id}`)).status).toBe(200);
    expect(await progress(from)).toEqual(before);
  });

  it.each(['pending', 'confirmed'])('đang %s: hủy đăng ký cũ, khóa mới giữ trạng thái, chưa có quyền', async (status) => {
    const { id } = await enroll(from, student, status);
    const { id: classId } = await createClass(to);
    expect(fieldOf(await transfer(id, { courseId: to.id, classId }))).toEqual([400, 'classId']);
    expect([await find(to), (await find(from)).status]).toEqual([null, status]);

    const res = await transfer(id, { courseId: to.id });
    expect([res.status, res.body.data]).toMatchObject([200, { status, grantedAt: null, class: null, transferredTo: null }]);
    expect((await listed({ studentId: student.id, courseId: from.id }))[0]).toMatchObject({ status: 'cancelled', transferredTo: ref(to) });
    expect((await student.api.get(`/courses/${to.id}`)).status).toBe(403);

    expect((await transfer(res.body.data.id, { courseId: from.id })).body.data).toMatchObject({ id, status, transferredTo: null });
  });

  it('từ chối khi trạng thái, khóa đích hoặc lớp không hợp lệ, không để lại thay đổi', async () => {
    const { id } = await enroll(from, student);
    expect(fieldOf(await transfer(id, { courseId: from.id }))).toEqual([400, 'courseId']);
    expect((await transfer(id, { courseId: MISSING_ID })).status).toBe(404);
    expect((await transfer(MISSING_ID, { courseId: to.id })).status).toBe(404);
    expect((await transfer(id, {})).status).toBe(400);
    for (const classId of [(await createClass(from)).id, (await createClass(to, { status: 'finished' })).id]) {
      expect(fieldOf(await transfer(id, { courseId: to.id, classId }))).toEqual([400, 'classId']);
    }
    expect([await find(to), (await find(from)).status]).toEqual([null, 'granted']);

    const target = await enroll(to, student);
    expect(result(await transfer(id, { courseId: to.id }))).toEqual([409, 'CONFLICT']);
    await prisma.enrollment.update({ where: { id }, data: { status: 'pending' } });
    for (const status of ['granted', 'pending', 'confirmed']) {
      await prisma.enrollment.update({ where: { id: target.id }, data: { status } });
      expect([status, ...result(await transfer(id, { courseId: to.id }))]).toEqual([status, 409, 'CONFLICT']);
    }
    await prisma.enrollment.delete({ where: { id: target.id } });
    for (const status of ['rejected', 'cancelled', 'revoked']) {
      await prisma.enrollment.update({ where: { id }, data: { status } });
      expect([status, ...result(await transfer(id, { courseId: to.id }))]).toEqual([status, 409, 'INVALID_TRANSITION']);
      expect(await find(to)).toBeNull();
    }
  });

  it('khóa đích đang chờ duyệt thì học sinh đang học được vào luôn', async () => {
    const { id } = await enroll(from, student);
    const target = await enroll(to, student, 'pending');
    expect((await transfer(id, { courseId: to.id })).body.data).toMatchObject({ id: target.id, status: 'granted' });
  });

  it('chuyển đồng thời không deadlock và không học hai khóa từ một đăng ký', async () => {
    const [third, fourth] = [await createCourse(), await createCourse()];
    for (let round = 0; round < 4; round += 1) {
      const user = await createUser('student');
      const [a, b] = [await enroll(from, user), await enroll(to, user)];
      const same = await Promise.all([transfer(a.id, { courseId: third.id }), transfer(a.id, { courseId: fourth.id })]);
      expect(same.map(({ status }) => status).sort()).toEqual([200, 409]);
      const target = same.find(({ status }) => status === 200).body.data;

      const crossed = await Promise.all([transfer(target.id, { courseId: from.id }), transfer(b.id, { courseId: from.id })]);
      expect(crossed.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(await prisma.enrollment.count({ where: { studentId: user.id, status: 'granted' } })).toBe(2);
    }
    const user = await createUser('student');
    const [a, b] = [await enroll(from, user), await enroll(to, user)];
    const apart = await Promise.all([transfer(a.id, { courseId: third.id }), transfer(b.id, { courseId: fourth.id })]);
    expect(apart.map(({ status }) => status)).toEqual([200, 200]);
  });
});
