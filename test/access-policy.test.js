import { beforeAll, describe, expect, it } from 'vitest';
import {
  MISSING_ID,
  assign,
  createCourse,
  createLesson,
  createQuestion,
  createUser,
  enroll,
  guest,
  opened,
  openPath,
  prisma,
  resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();

const COURSE_STATUSES = ['draft', 'active', 'inactive'];
const LESSONS = { open: opened, closed: {}, hidden: { ...opened, isActive: false } };
const ENROLLMENTS = ['pending', 'confirmed', 'granted', 'rejected', 'cancelled', 'revoked', null];
const world = {};

beforeAll(async () => {
  world.admin = await createUser('admin');
  world.assigned = await createUser('teacher');
  world.unassigned = await createUser('teacher');
  world.revoked = await createUser('teacher');
  world.students = new Map();
  for (const status of ENROLLMENTS) world.students.set(status, await createUser('student'));
  world.courses = {};
  for (const status of COURSE_STATUSES) {
    const course = await createCourse({ status });
    const lessons = {};
    let position = 0;
    for (const [state, data] of Object.entries(LESSONS)) {
      lessons[state] = await createLesson(course, (position += 1), data);
      await createQuestion(lessons[state]);
    }
    await assign(course, world.assigned);
    await prisma.courseTeacher.create({
      data: { courseId: course.id, teacherId: world.revoked.id, revokedAt: new Date() },
    });
    for (const [enrollment, student] of world.students) {
      if (enrollment) await enroll(course, student, enrollment);
    }
    world.courses[status] = { course, lessons };
  }
});

const expectCode = (res, code) =>
  expect([res.status, res.body.error?.code]).toEqual(code ? [403, code] : [200, undefined]);

function lessonOutcome(role, hasCourseAccess, state) {
  if (role === 'admin') return null;
  if (!hasCourseAccess || state === 'hidden') return 'FORBIDDEN';
  return role === 'student' && state === 'closed' ? 'LESSON_NOT_OPEN' : null;
}

describe.each(COURSE_STATUSES)('ma trận quyền, khóa %s', (courseStatus) => {
  const check = async (user, role, hasCourseAccess) => {
    const { course, lessons } = world.courses[courseStatus];
    for (const path of ['', '/lessons']) {
      expectCode(await user.api.get(`/courses/${course.id}${path}`), hasCourseAccess ? null : 'FORBIDDEN');
    }
    for (const [state, lesson] of Object.entries(lessons)) {
      const outcome = lessonOutcome(role, hasCourseAccess, state);
      expectCode(await user.api.get(`/lessons/${lesson.id}`), outcome);
      expectCode(await user.api.get(`/lessons/${lesson.id}/quiz`), role === 'student' ? outcome : 'FORBIDDEN');
      if (role === 'student') expectCode(await user.api.get(`/lessons/${lesson.id}/attempts`), outcome);
    }
  };

  it('admin luôn vào được', () => check(world.admin, 'admin', true));
  it('giáo viên được phân công vào được ở mọi trạng thái khóa', () => check(world.assigned, 'teacher', true));
  it('giáo viên chưa phân công bị chặn', () => check(world.unassigned, 'teacher', false));
  it('giáo viên đã thu hồi bị chặn', () => check(world.revoked, 'teacher', false));
  it.each(ENROLLMENTS)('học sinh có đăng ký %s', (enrollment) =>
    check(world.students.get(enrollment), 'student', enrollment === 'granted' && courseStatus === 'active'),
  );
});

describe('quyền thay đổi có hiệu lực ngay', () => {
  it('thu hồi học sinh, thu hồi giáo viên và ngừng khóa đều chặn request kế tiếp', async () => {
    const course = await createCourse();
    const lesson = await createLesson(course, 1, opened);
    const [teacher, student] = [await createUser('teacher'), await createUser('student')];
    await assign(course, teacher);
    const enrollment = await enroll(course, student);
    const path = `/lessons/${lesson.id}`;
    expectCode(await student.api.get(path));

    await world.admin.api.patch(`/enrollments/${enrollment.id}`, { status: 'revoked' });
    expectCode(await student.api.get(path), 'FORBIDDEN');
    await world.admin.api.patch(`/enrollments/${enrollment.id}`, { status: 'granted' });
    expectCode(await student.api.get(path));

    await world.admin.api.patch(`/courses/${course.id}`, { status: 'inactive' });
    expectCode(await student.api.get(path), 'FORBIDDEN');
    expectCode(await teacher.api.get(path));
    await world.admin.api.delete(`/courses/${course.id}/teachers/${teacher.id}`);
    expectCode(await teacher.api.get(path), 'FORBIDDEN');
  });

  it('đổi vai trò làm mất quyền cũ', async () => {
    const { course } = world.courses.active;
    const teacher = await createUser('teacher');
    await assign(course, teacher);
    await prisma.user.update({ where: { id: teacher.id }, data: { role: 'student' } });
    expectCode(await teacher.api.get(`/courses/${course.id}`), 'FORBIDDEN');
  });
});

describe('API quản trị', () => {
  const ADMIN_ENDPOINTS = [
    ['get', '/users'],
    ['post', '/users', {}],
    ['get', '/users/:id'],
    ['patch', '/users/:id', {}],
    ['post', '/users/:id/reset-password', {}],
    ['put', '/users/:id/avatar', {}],
    ['post', '/courses', {}],
    ['patch', '/courses/:id', {}],
    ['put', '/courses/:id/thumbnail', {}],
    ['post', '/courses/:id/lessons', {}],
    ['put', '/courses/:id/lessons/order', {}],
    ['patch', '/lessons/:id', {}],
    ['post', '/lessons/:id/assets', {}],
    ['delete', '/assets/:id'],
    ['get', '/courses/:id/teachers'],
    ['post', '/courses/:id/teachers', {}],
    ['delete', `/courses/:id/teachers/${MISSING_ID}`],
    ['get', '/enrollments'],
    ['post', '/enrollments', {}],
    ['patch', '/enrollments/:id', {}],
    ['patch', `/courses/:id/teachers/${MISSING_ID}`, {}],
    ['post', '/courses/:id/classes', {}],
    ['patch', '/classes/:id', {}],
    ['delete', '/classes/:id'],
    ['post', `/classes/:id/lessons/${MISSING_ID}/close`],
    ['post', '/enrollments/:id/transfer', {}],
    ['get', '/programs'],
    ['post', '/programs', {}],
    ['patch', '/programs/:id', {}],
    ['delete', '/programs/:id'],
    ['put', '/programs/order', {}],
    ['put', '/programs/:id/courses/order', {}],
    ['get', '/courses/:id/students/export'],
    ['get', '/courses/:id/lesson-stats/export'],
    ['get', '/audit-logs'],
  ];

  it.each(ADMIN_ENDPOINTS)('%s %s chỉ dành cho admin', async (method, path, body) => {
    const target = path.replace(':id', MISSING_ID);
    for (const user of [world.assigned, world.students.get('granted')]) {
      expectCode(await user.api[method](target, body), 'FORBIDDEN');
    }
    expect((await guest[method](target, body)).status).toBe(401);
  });

  it('API soạn câu hỏi: giáo viên bị tắt quyền và học sinh bị từ chối', async () => {
    const { lessons } = world.courses.active;
    const { id } = await prisma.question.findFirst({ where: { lessonId: lessons.open.id } });
    await prisma.courseTeacher.updateMany({ where: { teacherId: world.assigned.id }, data: { canManageQuestions: false } });
    const endpoints = [
      ['get', `/lessons/${lessons.open.id}/questions`],
      ['post', `/lessons/${lessons.open.id}/questions`, { type: 'short_answer', prompt: 'x', points: 1, options: [{ content: 'a' }] }],
      ['put', `/lessons/${lessons.open.id}/questions/order`, { questionIds: [id] }],
      ['patch', `/questions/${id}`, { points: 5 }],
      ['delete', `/questions/${id}`],
      ['put', `/questions/${id}/image`, {}],
      ['delete', `/questions/${id}/image`],
    ];
    for (const [method, path, body] of endpoints) {
      for (const user of [world.assigned, world.unassigned, world.students.get('granted')]) {
        expectCode(await user.api[method](path, body), 'FORBIDDEN');
      }
      expect((await guest[method](path, body)).status).toBe(401);
    }
    expect(await prisma.question.findUnique({ where: { id } })).toMatchObject({ points: 1 });
  });

  it('các API theo vai trò khác từ chối đúng người', async () => {
    const { course, lessons } = world.courses.active;
    const student = world.students.get('granted');
    expectCode(await student.api.post(openPath(lessons.closed)), 'FORBIDDEN');
    expectCode(await world.unassigned.api.post(openPath(lessons.closed)), 'FORBIDDEN');
    for (const path of [`/courses/${course.id}/classes`, `/classes/${course.id}`]) {
      for (const user of [world.admin, world.assigned]) expectCode(await user.api.get(path));
      for (const user of [world.unassigned, world.revoked, student]) expectCode(await user.api.get(path), 'FORBIDDEN');
      expect((await guest.get(path)).status).toBe(401);
    }
    expectCode(await world.assigned.api.post(`/lessons/${lessons.open.id}/attempts`, { answers: [] }), 'FORBIDDEN');
    expectCode(await student.api.get(`/courses/${course.id}/students`), 'FORBIDDEN');
    expectCode(await student.api.get(`/courses/${course.id}/lesson-stats`), 'FORBIDDEN');
    expectCode(await world.unassigned.api.get(`/courses/${course.id}/students`), 'FORBIDDEN');
    expectCode(await world.unassigned.api.get(`/courses/${course.id}/lesson-stats`), 'FORBIDDEN');
    for (const path of ['/dashboard', '/courses', `/lessons/${lessons.open.id}`]) {
      expect((await guest.get(path)).status).toBe(401);
    }
  });

  it('id sai định dạng hoặc không tồn tại trả 404', async () => {
    for (const id of ['abc', '1', MISSING_ID, "'; DROP TABLE users;--"]) {
      for (const path of ['courses', 'lessons', 'classes', 'users', 'attempts']) {
        expect((await world.admin.api.get(`/${path}/${encodeURIComponent(id)}`)).status).toBe(404);
      }
    }
    expect((await world.admin.api.get('/courses/%E0%A4%A')).status).toBe(400);
    expect((await world.admin.api.get('/khong-co')).status).toBe(404);
  });
});
