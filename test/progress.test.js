import { beforeAll, describe, expect, it } from 'vitest';
import {
  answersFor, assign, createClass, createCourse, createLesson, createQuestion, createUser, enroll, opened, prisma, resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();
const world = {};

// Khóa có 3 bài đang dùng (2 bài mở) và 1 bài ẩn.
// An: xong bài 1 (50% rồi 100%) và bài 2 (0%). Bình: xong bài 1 (50%). Chi: chưa học. Dũng: bị thu hồi, đã xong bài 1.
beforeAll(async () => {
  world.admin = await createUser('admin');
  world.teacher = await createUser('teacher');
  world.outsider = await createUser('teacher');
  world.course = await createCourse({ name: 'Khóa chính', code: 'MAIN' });
  world.other = await createCourse({ name: 'Khóa khác' });
  await assign(world.course, world.teacher);
  await assign(world.other, world.outsider);
  world.lessons = [
    await createLesson(world.course, 1, opened),
    await createLesson(world.course, 2, opened),
    await createLesson(world.course, 3),
    await createLesson(world.course, 4, { ...opened, isActive: false }),
  ];
  const [first, second, , hidden] = world.lessons;
  const q1 = [await createQuestion(first, 1), await createQuestion(first, 2)];
  const q2 = [await createQuestion(second, 1)];
  await createQuestion(hidden, 1);
  for (const fullName of ['An', 'Bình', 'Chi', 'Dũng']) {
    const student = await createUser('student', { fullName, email: null });
    world[fullName] = student;
    world[`${fullName}Enrollment`] = await enroll(world.course, student);
  }
  const study = async (student, lesson, ...bodies) => {
    await student.api.get(`/lessons/${lesson.id}`);
    for (const body of bodies) await student.api.post(`/lessons/${lesson.id}/attempts`, body);
  };
  await study(world.An, first, answersFor(q1, 2), answersFor(q1, 1));
  await study(world.An, second, answersFor(q2, 0));
  await study(world.Bình, first, answersFor(q1, 1));
  await study(world.Dũng, first, answersFor(q1, 2));
  await world.admin.api.patch(`/enrollments/${world.DũngEnrollment.id}`, { status: 'revoked' });
  await prisma.lessonProgress.create({
    data: { lessonId: hidden.id, userId: world.An.id, firstViewedAt: new Date(), completedAt: new Date() },
  });
});

describe('tiến trình', () => {
  it('học sinh xem tiến trình của mình, điểm là lượt cao nhất', async () => {
    const { data } = (await world.An.api.get(`/courses/${world.course.id}/progress`)).body;
    expect(data.summary).toEqual({ totalLessons: 3, openedLessons: 2, completedLessons: 2, completionPercent: 67 });
    expect(data.student).toEqual({ id: world.An.id, fullName: 'An' });
    expect(data.lessons.map((item) => [item.status, item.attemptCount, item.best?.score ?? null])).toEqual([
      ['completed', 2, 2], ['completed', 1, 0], ['locked', 0, null],
    ]);
    const history = await world.An.api.get(`/lessons/${world.lessons[0].id}/attempts`);
    expect(history.body.data.map((attempt) => attempt.score)).toEqual([1, 2]);
    expect(data.lessons[0].best.id).toBe(history.body.data[1].id);
  });

  it('điểm bằng nhau thì lấy lượt mới hơn', async () => {
    const lesson = world.lessons[1];
    const at = (minute) => new Date(Date.UTC(2026, 0, 1, 0, minute));
    const create = (score, maxScore, submittedAt) =>
      prisma.quizAttempt.create({
        data: { lessonId: lesson.id, userId: world.Chi.id, score, maxScore, correctCount: 1, totalCount: 2, submittedAt },
      });
    await create(1, 2, at(1));
    const newest = await create(5, 10, at(2));
    await create(4, 10, at(3));
    const { data } = (await world.Chi.api.get(`/courses/${world.course.id}/progress`)).body;
    expect(data.lessons[1].best.id).toBe(newest.id);
    await prisma.quizAttempt.deleteMany({ where: { userId: world.Chi.id } });
  });

  it('giáo viên xem học sinh của khóa mình, có lọc và tìm', async () => {
    const list = async (user, query = {}) =>
      (await user.api.get(`/courses/${world.course.id}/students`).query(query)).body;
    const all = await list(world.teacher);
    expect(all.meta).toEqual({ page: 1, pageSize: 20, total: 3 });
    expect(all.data.map((item) => [item.student.fullName, item.progress.completionPercent, item.averageBestPercent])).toEqual([
      ['An', 67, 50], ['Bình', 33, 50], ['Chi', 0, null],
    ]);
    const names = (body) => body.data.map((item) => item.student.fullName);
    expect(names(await list(world.teacher, { progress: 'not_started' }))).toEqual(['Chi']);
    expect(names(await list(world.teacher, { progress: 'in_progress' }))).toEqual(['An', 'Bình']);
    expect((await list(world.teacher, { progress: 'completed' })).meta.total).toBe(0);
    expect(names(await list(world.teacher, { q: 'BÌNH' }))).toEqual(['Bình']);
    expect(names(await list(world.teacher, { includeRevoked: 'true' }))).toEqual(['An', 'Bình', 'Chi']);
    const second = await list(world.teacher, { page: 2, pageSize: 2, sort: '-name' });
    expect([names(second), second.meta.total]).toEqual([['An'], 3]);

    const withRevoked = await list(world.admin, { includeRevoked: 'true' });
    expect(withRevoked.data.map((item) => item.enrollmentStatus)).toEqual(['granted', 'granted', 'granted', 'revoked']);
  });

  it('chỉ xem được tiến trình học sinh trong phạm vi của mình', async () => {
    const path = `/courses/${world.course.id}/progress`;
    const get = async (user, studentId) => (await user.api.get(path).query(studentId ? { studentId } : {})).status;
    expect(await get(world.teacher, world.An.id)).toBe(200);
    expect(await get(world.teacher)).toBe(400);
    expect(await get(world.teacher, world.Dũng.id)).toBe(403);
    expect(await get(world.admin, world.Dũng.id)).toBe(200);
    expect(await get(world.outsider, world.An.id)).toBe(403);
    expect(await get(world.An, world.Bình.id)).toBe(403);
    expect(await get(world.admin, world.outsider.id)).toBe(404);
  });

  it('thống kê theo bài chỉ tính học sinh đang có quyền', async () => {
    const { data } = (await world.teacher.api.get(`/courses/${world.course.id}/lesson-stats`)).body;
    expect(data.studentCount).toBe(3);
    expect(
      data.lessons.map((item) => [item.position, item.openClassCount, item.hasQuiz, item.completedCount, item.attemptedCount, item.averageBestPercent]),
    ).toEqual([[1, 1, true, 2, 2, 75], [2, 1, true, 1, 1, 0], [3, 0, false, 0, 0, null]]);
  });
});

describe('xuất CSV', () => {
  const lines = (res) => res.text.replace('\uFEFF', '').trimEnd().split('\r\n');

  it('học sinh: đủ mọi trang, theo bộ lọc, mở được bằng Excel', async () => {
    const get = (query = {}) => world.admin.api.get(`/courses/${world.course.id}/students/export`).query(query);
    const res = await get({ pageSize: 1 });
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="?tien-trinh-MAIN\.csv"?$/);
    expect(res.text.startsWith('\uFEFFHọ và tên,Email,')).toBe(true);
    expect(lines(res).slice(1)).toEqual([
      `An,,${world.An.username},Lớp mặc định,Đang có quyền,3,2,2,67,50`,
      `Bình,,${world.Bình.username},Lớp mặc định,Đang có quyền,3,2,1,33,50`,
      `Chi,,${world.Chi.username},Lớp mặc định,Đang có quyền,3,2,0,0,`,
    ]);
    expect(lines(await get({ q: 'bình' }))).toHaveLength(2);
    expect(lines(await get({ progress: 'not_started' }))[1]).toMatch(/^Chi,/);
    expect(lines(await get({ includeRevoked: 'true', sort: '-name' }))[1]).toMatch(/^Dũng,.*Đã thu hồi/);
    expect((await get({ progress: 'sai' })).status).toBe(400);
  });

  it('bài học; giáo viên không xuất được', async () => {
    const path = `/courses/${world.course.id}/lesson-stats/export`;
    expect(lines(await world.admin.api.get(path)).slice(1)).toEqual([
      '1,Bài 1,1,Có,3,2,2,75', '2,Bài 2,1,Có,3,1,1,0', '3,Bài 3,0,Không,3,0,0,',
    ]);
    for (const user of [world.teacher, world.An]) expect((await user.api.get(path)).status).toBe(403);
  });

  it('vô hiệu công thức và bọc ký tự đặc biệt', async () => {
    const course = await createCourse({ status: 'draft' });
    const titles = ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', 'a "b", c', '=HYPERLINK("x")'];
    for (const [index, title] of titles.entries()) await createLesson(course, index + 1, { title });
    const res = await world.admin.api.get(`/courses/${course.id}/lesson-stats/export`);
    await world.admin.api.delete(`/courses/${course.id}`);
    expect(lines(res).slice(1).map((line) => /^\d+,(.*),0,Không,/.exec(line)[1])).toEqual([
      "'=1+1", "'+1", "'-1", "'@SUM(A1)", "'\tx", '"a ""b"", c"', `"'=HYPERLINK(""x"")"`,
    ]);
  });
});

describe('dashboard', () => {
  it('admin', async () => {
    const { data } = (await world.admin.api.get('/dashboard')).body;
    expect(data).toEqual({
      role: 'admin', studentCount: 4, teacherCount: 2, courseCount: 2, activeCourseCount: 2, activeClassCount: 2,
      grantedCount: 3, averageCompletionPercent: 33,
      todo: { pendingEnrollments: 0, confirmedEnrollments: 0, unassignedStudents: 0, newConsultations: 0, classesWithoutTeacher: 0, pendingEssays: 0 },
      courses: [
        { id: world.course.id, code: 'MAIN', name: 'Khóa chính', studentCount: 3, activeClassCount: 1, averageCompletionPercent: 33 },
      ],
    });
  });

  it('giáo viên chỉ thấy lớp mình dạy và khóa chưa được giao lớp', async () => {
    const waiting = await createCourse({ name: 'Khóa chờ lớp', status: 'draft' });
    await prisma.courseTeacher.create({ data: { courseId: waiting.id, teacherId: world.teacher.id } });
    await createClass(waiting);
    const { id, fullName, email, username } = world.teacher;
    const { data } = (await world.teacher.api.get('/dashboard')).body;
    expect(data).toEqual({
      role: 'teacher',
      classes: [
        {
          id: world.course.id, name: 'Lớp mặc định', status: 'active', startDate: null, endDate: null, note: '',
          course: { id: world.course.id, code: 'MAIN', name: 'Khóa chính', status: 'active' },
          teachers: [{ id, fullName, email, username }], weeklySlots: [], studentCount: 3, lessonCount: 3, openedLessonCount: 2,
          averageCompletionPercent: 33, averageBestPercent: 50, createdAt: expect.any(String),
        },
      ],
      coursesWithoutClass: [{ id: waiting.id, code: waiting.code, name: 'Khóa chờ lớp' }],
      pendingEssays: 0,
    });
  });

  it('học sinh', async () => {
    const an = (await world.An.api.get('/dashboard')).body.data;
    expect(an.courses).toHaveLength(1);
    expect(an.courses[0].class).toEqual({ name: 'Lớp mặc định', status: 'active', teachers: [world.teacher.fullName] });
    expect(an.courses[0]).toMatchObject({ openLessons: [], lockedLessonCount: 1, progress: { completionPercent: 67 }, hasThumbnail: false });
    expect(an.recentAttempts.map((item) => [item.lessonTitle, item.score, item.maxScore])).toEqual([['Bài 2', 0, 1], ['Bài 1', 1, 2], ['Bài 1', 2, 2]]);
    const binh = (await world.Bình.api.get('/dashboard')).body.data;
    expect(binh.courses[0].openLessons).toEqual([{ id: world.lessons[1].id, title: 'Bài 2', position: 2 }]);
    const dung = (await world.Dũng.api.get('/dashboard')).body.data;
    expect(dung).toEqual({ role: 'student', courses: [], recentAttempts: [] });
  });
});
