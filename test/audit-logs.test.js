import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  answersFor, assign, closePath, createCourse, createLesson, createQuestion, createUser, defaultClass, enroll, openFor, openPath, prisma,
  progressOf, resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();
let admin, teacher, student, course, lesson;
beforeAll(async () => {
  admin = await createUser('admin', { fullName: 'Quản trị' });
});
beforeEach(async () => {
  course = await createCourse({ name: 'Khóa nhật ký' });
  lesson = await createLesson(course, 1);
  teacher = await createUser('teacher', { fullName: 'Cô Lan' });
  student = await createUser('student', { fullName: 'Bé An' });
});
const logs = async (query = {}) => (await admin.api.get('/audit-logs').query({ courseId: course.id, ...query })).body;
const actions = async (query) => (await logs(query)).data.map(({ action }) => action);
const history = (user = admin) => user.api.get(`/lessons/${lesson.id}/history`);

describe('nhật ký thao tác', () => {
  it('ghi mọi thao tác cấp quyền và mở bài, chỉ khi trạng thái thực sự đổi', async () => {
    const teachers = `/courses/${course.id}/teachers`;
    await admin.api.post(teachers, { teacherId: teacher.id });
    await admin.api.post(teachers, { teacherId: teacher.id });
    for (const canManageQuestions of [false, true, true, false]) await admin.api.patch(`${teachers}/${teacher.id}`, { canManageQuestions });
    const { id: classId } = await defaultClass(course);
    for (const teacherIds of [[teacher.id], [teacher.id]]) await admin.api.patch(`/classes/${classId}`, { teacherIds });
    const enrollment = await enroll(course, student, 'pending');
    const changes = [
      { status: 'confirmed' }, { status: 'granted' }, { status: 'granted' }, { classId }, { classId }, { status: 'revoked' },
    ];
    for (const change of changes) await admin.api.patch(`/enrollments/${enrollment.id}`, change);
    for (const [user, action] of [[teacher, 'open'], [teacher, 'open'], [admin, 'close'], [admin, 'close']]) {
      expect((await user.api.post((action === 'open' ? openPath : closePath)(lesson))).status).toBe(200);
    }
    await admin.api.delete(`${teachers}/${teacher.id}`);
    await admin.api.delete(`${teachers}/${teacher.id}`);

    const { data, meta } = await logs();
    expect(data.map(({ action }) => action).reverse()).toEqual([
      'teacher_assigned', 'question_permission_revoked', 'question_permission_granted', 'question_permission_revoked', 'class_teacher_assigned',
      'enrollment_granted', 'student_class_changed', 'enrollment_revoked', 'lesson_opened', 'lesson_closed', 'teacher_revoked',
    ]);
    expect(meta.total).toBe(11);
    expect(data.at(-1)).toEqual({
      id: expect.any(String), action: 'teacher_assigned', actor: { id: admin.id, fullName: 'Quản trị' },
      course: { id: course.id, name: 'Khóa nhật ký' }, lesson: null, class: null, target: { id: teacher.id, fullName: 'Cô Lan' },
      createdAt: expect.any(String),
    });
    expect(data[2]).toMatchObject({
      actor: { fullName: 'Cô Lan' }, lesson: { id: lesson.id, title: 'Bài 1' }, class: { id: classId, name: 'Lớp mặc định' }, target: null,
    });

    expect(await actions({ action: 'enrollment_granted' })).toEqual(['enrollment_granted']);
    expect(await actions({ q: 'bé an' })).toEqual(['enrollment_revoked', 'student_class_changed', 'enrollment_granted']);
    expect((await logs({ q: 'Cô Lan', pageSize: 2, page: 2 })).meta).toEqual({ page: 2, pageSize: 2, total: 7 });
    expect((await admin.api.get('/audit-logs?action=xoa')).status).toBe(400);
  });

  it('thao tác song song chỉ ghi một dòng', async () => {
    await assign(course, teacher);
    const repeat = (call) => Promise.all(Array.from({ length: 5 }, call));
    await repeat(() => admin.api.patch(`/courses/${course.id}/teachers/${teacher.id}`, { canManageQuestions: false }));
    await repeat(() => teacher.api.post(openPath(lesson)));
    await repeat(() => admin.api.post(closePath(lesson)));
    await repeat(() => admin.api.delete(`/courses/${course.id}/teachers/${teacher.id}`));
    expect((await actions()).reverse()).toEqual(['question_permission_revoked', 'lesson_opened', 'lesson_closed', 'teacher_revoked']);
  });

  it('giữ tên lúc thao tác, id là null khi đối tượng đã bị xóa', async () => {
    await assign(course, teacher);
    await teacher.api.post(openPath(lesson));
    await admin.api.patch(`/lessons/${lesson.id}`, { title: 'Tên mới' });
    expect((await logs()).data[0].lesson).toEqual({ id: lesson.id, title: 'Bài 1' });
    const { id } = (await logs()).data[0];
    expect((await admin.api.delete(`/courses/${course.id}`)).status).toBe(204);
    expect((await admin.api.delete(`/users/${teacher.id}`)).status).toBe(204);
    const log = (await admin.api.get('/audit-logs')).body.data.find((item) => item.id === id);
    expect(log).toMatchObject({
      actor: { id: null, fullName: 'Cô Lan' }, course: { id: null, name: 'Khóa nhật ký' }, lesson: { id: null, title: 'Bài 1' }, target: null,
    });
  });

  it('chỉ Admin xem nhật ký; lịch sử bài chỉ cho Admin và giáo viên của khóa', async () => {
    const outsider = await createUser('teacher');
    await Promise.all([assign(course, teacher), enroll(course, student)]);
    await teacher.api.post(openPath(lesson));
    await admin.api.post(closePath(lesson));
    for (const user of [teacher, student]) expect((await user.api.get('/audit-logs')).status).toBe(403);
    expect([(await history(outsider)).status, (await history(student)).status]).toEqual([403, 403]);
    for (const user of [admin, teacher]) {
      expect((await history(user)).body.data.map(({ action }) => action)).toEqual(['lesson_closed', 'lesson_opened']);
    }
  });
});

describe('khóa lại bài học', () => {
  it('học sinh bị chặn ngay, tiến trình còn nguyên, giáo viên mở lại được', async () => {
    await Promise.all([assign(course, teacher), enroll(course, student)]);
    const question = await createQuestion(lesson);
    const path = `/lessons/${lesson.id}`;
    await teacher.api.post(openPath(lesson));
    await student.api.get(path);
    const attempt = (await student.api.post(`${path}/attempts`, answersFor([question]))).body.data;
    const before = await progressOf(lesson, student);
    const recent = async () => (await student.api.get('/dashboard')).body.data.recentAttempts.map(({ isOpen }) => isOpen);
    expect(await recent()).toEqual([true]);

    for (const user of [teacher, student]) expect((await user.api.post(closePath(lesson))).status).toBe(403);
    const closed = await admin.api.post(closePath(lesson));
    expect(closed.body.data).toMatchObject({ id: lesson.id, isOpen: false, openedAt: null, openedBy: null });
    const blocked = [
      student.api.get(path), student.api.get(`${path}/quiz`), student.api.get(`/attempts/${attempt.id}`),
      student.api.post(`${path}/attempts`, answersFor([question])),
    ];
    for (const res of await Promise.all(blocked)) expect([res.status, res.body.error.code]).toEqual([403, 'LESSON_NOT_OPEN']);
    expect(await progressOf(lesson, student)).toEqual(before);
    expect(await recent()).toEqual([false]);
    const [item] = (await student.api.get(`/courses/${course.id}/lessons`)).body.data;
    expect(item).toMatchObject({ status: 'completed', isOpen: false });

    expect((await teacher.api.post(openPath(lesson))).body.data.isOpen).toBe(true);
    expect((await student.api.get(`/attempts/${attempt.id}`)).body.data).toEqual(attempt);
    await admin.api.patch(path, { isActive: false });
    expect(await recent()).toEqual([false]);
  });

  it('khóa bài trong lúc cả lớp nộp: không lượt nào được lưu sau khi khóa', async () => {
    await openFor(await defaultClass(course), lesson);
    const question = await createQuestion(lesson);
    const students = await Promise.all(Array.from({ length: 15 }, () => createUser('student')));
    await Promise.all(students.map((user) => enroll(course, user)));
    await Promise.all(students.map((user) => user.api.get(`/lessons/${lesson.id}`)));
    const [closed, ...results] = await Promise.all([
      admin.api.post(closePath(lesson)),
      ...students.map((user) => user.api.post(`/lessons/${lesson.id}/attempts`, answersFor([question]))),
    ]);
    expect(closed.status).toBe(200);
    expect(results.every(({ status }) => [201, 403].includes(status))).toBe(true);
    const saved = results.filter(({ status }) => status === 201).length;
    expect(await prisma.quizAttempt.count({ where: { lessonId: lesson.id } })).toBe(saved);
  });
});
