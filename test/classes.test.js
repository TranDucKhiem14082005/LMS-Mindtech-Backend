import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MISSING_ID, answersFor, assign, closePath, createClass, createCourse, createLesson, createQuestion, createUser, enroll, openFor,
  openPath, prisma, resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();
let admin;
beforeAll(async () => {
  admin = await createUser('admin');
});
const result = ({ status, body }) => [status, body.error?.code];
const fieldOf = ({ status, body }) => [status, body.error?.details?.[0].field];

describe('quản lý lớp', () => {
  let course, path;
  beforeEach(async () => {
    course = await createCourse();
    path = `/courses/${course.id}/classes`;
  });
  const actions = async () =>
    (await admin.api.get('/audit-logs').query({ courseId: course.id })).body.data.map(({ action }) => action).reverse();

  it('tạo, xem, sửa; mặc định sắp khai giảng', async () => {
    const created = await admin.api.post(path, { name: ' Lớp A ', startDate: '2026-01-05', endDate: '2026-01-05' });
    expect(created.status).toBe(201);
    expect(created.body.data).toEqual({
      id: expect.any(String), name: 'Lớp A', status: 'upcoming', startDate: '2026-01-05', endDate: '2026-01-05', note: '',
      course: { id: course.id, code: course.code, name: course.name, status: 'active' }, teachers: [], weeklySlots: [], lessonCount: 0,
      openedLessonCount: 0, studentCount: 0, averageCompletionPercent: 0, averageBestPercent: null, createdAt: expect.any(String),
    });
    const { id } = created.body.data;
    const updated = await admin.api.patch(`/classes/${id}`, { status: 'active', endDate: null, note: 'Tối thứ 3' });
    expect(updated.body.data).toEqual({ ...created.body.data, status: 'active', endDate: null, note: 'Tối thứ 3' });
    expect((await admin.api.get(`/classes/${id}`)).body.data).toEqual(updated.body.data);
    expect((await admin.api.post(`/courses/${MISSING_ID}/classes`, { name: 'x' })).status).toBe(404);
    expect((await admin.api.patch(`/classes/${MISSING_ID}`, { name: 'x' })).status).toBe(404);
  });

  it('danh sách: đang học, sắp khai giảng, đã kết thúc', async () => {
    for (const status of ['finished', 'upcoming', 'active']) await createClass(course, { name: status, status });
    expect((await admin.api.get(path)).body.data.map(({ name }) => name)).toEqual(['active', 'upcoming', 'finished']);
    expect((await admin.api.get(`/courses/${(await createCourse()).id}/classes`)).body.data).toEqual([]);
  });

  it('chặn tên trùng trong khóa và ngày kết thúc trước khai giảng', async () => {
    const [first, second] = [await createClass(course, { name: 'Lớp A' }), await createClass(course, { name: 'Lớp B' })];
    for (const res of [await admin.api.post(path, { name: 'lớp a' }), await admin.api.patch(`/classes/${second.id}`, { name: 'LỚP A' })]) {
      expect([...result(res), res.body.error.details]).toEqual([
        409, 'CONFLICT', [{ field: 'name', message: 'Khóa học này đã có lớp trùng tên.' }],
      ]);
    }
    expect((await admin.api.post(`/courses/${(await createCourse()).id}/classes`, { name: 'Lớp A' })).status).toBe(201);

    const dates = { startDate: '2026-03-02', endDate: '2026-03-01' };
    expect(fieldOf(await admin.api.post(path, { name: 'Lớp C', ...dates }))).toEqual([400, 'endDate']);
    await admin.api.patch(`/classes/${first.id}`, { startDate: dates.startDate });
    expect(fieldOf(await admin.api.patch(`/classes/${first.id}`, { endDate: dates.endDate }))).toEqual([400, 'endDate']);
    for (const body of [{ name: '' }, { name: 'x', startDate: '2026-02-30' }, { name: 'x', status: 'xoa' }]) {
      expect((await admin.api.post(path, body)).status).toBe(400);
    }
  });

  it('giao giáo viên tự thêm phân công khóa; gỡ khỏi lớp vẫn còn khóa; gỡ khỏi khóa thì mất lớp', async () => {
    const [lan, minh] = [await createUser('teacher', { fullName: 'Lan' }), await createUser('teacher', { fullName: 'Minh' })];
    const created = await admin.api.post(path, { name: 'Lớp A', status: 'active', teacherIds: [minh.id, lan.id] });
    expect(created.body.data.teachers.map(({ fullName }) => fullName)).toEqual(['Lan', 'Minh']);
    const { id } = created.body.data;
    const other = await createClass(course);
    await admin.api.patch(`/classes/${other.id}`, { teacherIds: [lan.id] });
    const assigned = async () => (await admin.api.get(`/courses/${course.id}/teachers`)).body.data.map(({ teacher }) => teacher.id);
    expect(await assigned()).toEqual([lan.id, minh.id]);
    expect((await lan.api.get('/notifications')).body.meta.total).toBe(1);
    expect((await lan.api.get(path)).body.data).toHaveLength(2);

    expect((await admin.api.patch(`/classes/${id}`, { teacherIds: [lan.id] })).body.data.teachers).toHaveLength(1);
    expect(await assigned()).toEqual([lan.id, minh.id]);
    expect([(await minh.api.get(`/courses/${course.id}`)).status, (await minh.api.get(`/classes/${id}`)).status]).toEqual([200, 403]);
    expect((await minh.api.get('/dashboard')).body.data).toMatchObject({ classes: [], coursesWithoutClass: [{ id: course.id }] });

    await admin.api.delete(`/courses/${course.id}/teachers/${lan.id}`);
    for (const classId of [id, other.id]) {
      expect((await lan.api.get(`/classes/${classId}`)).status).toBe(403);
      expect((await admin.api.get(`/classes/${classId}`)).body.data.teachers).toEqual([]);
    }
    await admin.api.post(`/courses/${course.id}/teachers`, { teacherId: lan.id });
    expect((await lan.api.get(path)).body.data).toEqual([]);
    expect(await actions()).toEqual([
      ...Array(2).fill(['teacher_assigned', 'class_teacher_assigned']).flat(), 'class_teacher_assigned', 'class_teacher_removed',
      'teacher_revoked', 'teacher_assigned',
    ]);
  });

  it('chỉ giao cho giáo viên đang hoạt động, sai một người thì không đổi gì', async () => {
    const teacher = await createUser('teacher');
    const [locked, student] = [await createUser('teacher', { status: 'locked' }), await createUser('student')];
    for (const user of [locked, student, admin]) {
      expect(fieldOf(await admin.api.post(path, { name: 'Lớp A', teacherIds: [teacher.id, user.id] }))).toEqual([400, 'teacherIds']);
    }
    expect((await admin.api.post(path, { name: 'Lớp A', teacherIds: [MISSING_ID] })).status).toBe(404);
    expect(await prisma.courseClass.count({ where: { courseId: course.id } })).toBe(0);
    expect(await prisma.courseTeacher.count({ where: { courseId: course.id } })).toBe(0);
  });

  it('giao chéo nhiều giáo viên vào nhiều lớp cùng lúc không deadlock', async () => {
    const teachers = [await createUser('teacher'), await createUser('teacher'), await createUser('teacher')];
    const ids = teachers.map(({ id }) => id);
    const classes = await Promise.all(Array.from({ length: 6 }, () => createClass(course)));
    for (let round = 0; round < 3; round += 1) {
      await prisma.courseTeacher.deleteMany({ where: { courseId: course.id } });
      await prisma.classTeacher.deleteMany({ where: { class: { courseId: course.id } } });
      const results = await Promise.all(
        classes.map(({ id }, index) => admin.api.patch(`/classes/${id}`, { teacherIds: index % 2 ? ids : ids.toReversed() })),
      );
      expect(results.map(({ status }) => status)).toEqual(Array(6).fill(200));
      expect(await prisma.courseTeacher.count({ where: { courseId: course.id } })).toBe(3);
    }
  });

  it('chỉ xóa lớp chưa có học sinh và chưa mở bài', async () => {
    const [empty, used, openedClass] = [await createClass(course), await createClass(course), await createClass(course)];
    const teacher = await createUser('teacher');
    await assign(course, teacher, empty);
    const enrollment = await enroll(course, await createUser('student'), 'granted', used);
    await openFor(openedClass, await createLesson(course));
    expect((await admin.api.delete(`/classes/${empty.id}`)).status).toBe(204);
    expect((await admin.api.delete(`/classes/${empty.id}`)).status).toBe(404);
    expect((await teacher.api.get(`/courses/${course.id}`)).status).toBe(200);
    for (const { id } of [used, openedClass]) expect(result(await admin.api.delete(`/classes/${id}`))).toEqual([409, 'IN_USE']);
    await admin.api.patch(`/enrollments/${enrollment.id}`, { status: 'revoked' });
    expect(result(await admin.api.delete(`/classes/${used.id}`))).toEqual([409, 'IN_USE']);
  });
});

describe('mở bài riêng từng lớp', () => {
  let course, lessons, first, second, lan, minh, an, binh, chi, question;
  const attemptsPath = () => `/lessons/${lessons[0].id}/attempts`;
  beforeEach(async () => {
    course = await createCourse();
    lessons = [await createLesson(course, 1), await createLesson(course, 2)];
    question = await createQuestion(lessons[0]);
    [first, second] = [await createClass(course, { name: 'Lớp 1' }), await createClass(course, { name: 'Lớp 2' })];
    [lan, minh] = [await createUser('teacher'), await createUser('teacher')];
    [an, binh, chi] = [await createUser('student'), await createUser('student'), await createUser('student')];
    await assign(course, lan, first);
    await assign(course, minh, second);
    await enroll(course, an, 'granted', first);
    await enroll(course, binh, 'granted', second);
    await prisma.enrollment.create({ data: { courseId: course.id, studentId: chi.id, status: 'granted', grantedAt: new Date() } });
  });
  const open = (teacher, courseClass, lesson = lessons[0]) => teacher.api.post(openPath(lesson, courseClass.id));
  const view = (user, lesson = lessons[0]) => user.api.get(`/lessons/${lesson.id}`);

  it('mở ở lớp 1 thì chỉ lớp 1 vào được; khóa lại chỉ ảnh hưởng lớp đó', async () => {
    const res = await open(lan, first);
    expect(res.body.data).toMatchObject({ isOpen: true, openClassCount: 1, openedBy: { id: lan.id } });
    expect((await view(an)).status).toBe(200);
    for (const user of [binh, chi]) {
      const blocked = [view(user), user.api.get(`/lessons/${lessons[0].id}/quiz`), user.api.post(attemptsPath(), answersFor([question]))];
      for (const item of await Promise.all(blocked)) expect(result(item)).toEqual([403, 'LESSON_NOT_OPEN']);
    }
    await open(minh, second);
    expect((await view(binh)).status).toBe(200);
    expect((await admin.api.post(closePath(lessons[0], first.id))).body.data).toMatchObject({ isOpen: false, openedAt: null });
    expect([result(await view(an)), (await view(binh)).status]).toEqual([[403, 'LESSON_NOT_OPEN'], 200]);
  });

  it('chưa xếp lớp: thấy lộ trình, mọi bài khóa', async () => {
    await open(lan, first);
    const list = (await chi.api.get(`/courses/${course.id}/lessons`)).body.data;
    expect(list.map(({ isOpen, status }) => [isOpen, status])).toEqual([[false, 'locked'], [false, 'locked']]);
    expect((await chi.api.get(`/courses/${course.id}`)).body.data).toMatchObject({ class: null, openedLessonCount: 0 });
    expect((await chi.api.get('/dashboard')).body.data.courses[0]).toMatchObject({ class: null, openLessons: [], lockedLessonCount: 2 });
    expect((await chi.api.get(`/courses/${course.id}/progress`)).body.data).toMatchObject({ class: null, summary: { openedLessons: 0 } });
  });

  it('giáo viên lớp 2 không mở, không xem được gì của lớp 1', async () => {
    await open(lan, first);
    await view(an);
    const attempt = (await an.api.post(attemptsPath(), answersFor([question]))).body.data;
    expect(result(await open(minh, first))).toEqual([403, 'FORBIDDEN']);

    const forbidden = [
      `/classes/${first.id}`, `/courses/${course.id}/students?classId=${first.id}`, `/courses/${course.id}/lessons?classId=${first.id}`,
      `/courses/${course.id}/lesson-stats?classId=${first.id}`, `/courses/${course.id}/progress?studentId=${an.id}`,
      `/courses/${course.id}/progress?studentId=${chi.id}`, `${attemptsPath()}?studentId=${an.id}`, `/attempts/${attempt.id}`,
      `/attempts/${attempt.id}/answers/1/image`,
    ];
    for (const path of forbidden) expect([path, ...result(await minh.api.get(path))]).toEqual([path, 403, 'FORBIDDEN']);
    for (const path of forbidden.slice(0, 5)) expect([path, (await lan.api.get(path)).status]).toEqual([path, 200]);
    expect((await lan.api.get(`/attempts/${attempt.id}`)).status).toBe(200);

    const dataOf = async (teacher, path) => (await teacher.api.get(path)).body.data;
    const seen = async (teacher) => ({
      classes: (await dataOf(teacher, `/courses/${course.id}/classes`)).map(({ id }) => id),
      students: (await dataOf(teacher, `/courses/${course.id}/students`)).map(({ student }) => student.id),
      history: (await dataOf(teacher, `/lessons/${lessons[0].id}/history`)).length,
      lessonClasses: (await dataOf(teacher, `/lessons/${lessons[0].id}`)).classes.map(({ id, isOpen }) => [id, isOpen]),
      openClassCount: (await dataOf(teacher, `/courses/${course.id}/lessons`))[0].openClassCount,
    });
    expect(await seen(lan)).toEqual({
      classes: [first.id], students: [an.id], history: 1, lessonClasses: [[first.id, true]], openClassCount: 1,
    });
    expect(await seen(minh)).toEqual({
      classes: [second.id], students: [binh.id], history: 0, lessonClasses: [[second.id, false]], openClassCount: 0,
    });
    const stats = await dataOf(minh, `/courses/${course.id}/lesson-stats`);
    expect([stats.studentCount, stats.lessons[0]]).toEqual([
      1, expect.objectContaining({ openClassCount: 0, completedCount: 0, attemptedCount: 0, averageBestPercent: null }),
    ]);
    expect(await dataOf(minh, `/courses/${course.id}`)).toMatchObject({ studentCount: 1, classCount: 1, unassignedCount: 0 });
    expect(await dataOf(admin, `/courses/${course.id}`)).toMatchObject({ studentCount: 3, classCount: 2, classesWithoutTeacher: 0, unassignedCount: 1 });
    for (const status of ['upcoming', 'finished']) await createClass(course, { status });
    expect(await dataOf(admin, `/courses/${course.id}`)).toMatchObject({ classCount: 4, classesWithoutTeacher: 1 });
  });

  it('giáo viên của khóa nhưng chưa dạy lớp nào thì không thấy học sinh nào', async () => {
    const teacher = await createUser('teacher');
    await prisma.courseTeacher.create({ data: { courseId: course.id, teacherId: teacher.id } });
    await open(lan, first);
    const get = async (path) => (await teacher.api.get(`/courses/${course.id}${path}`)).body.data;
    expect([await get('/students'), await get('/students?unassigned=true'), await get('/classes')]).toEqual([[], [], []]);
    expect(await get('/lesson-stats')).toMatchObject({ studentCount: 0, lessons: [{ openClassCount: 0 }, { openClassCount: 0 }] });
    expect((await get('/lessons')).map(({ isOpen }) => isOpen)).toEqual([false, false]);
  });

  it('Admin lọc học sinh và thống kê theo lớp hoặc chưa xếp lớp', async () => {
    const students = async (query) =>
      (await admin.api.get(`/courses/${course.id}/students`).query(query)).body.data.map((item) => [item.student.id, item.class?.id ?? null]);
    expect(await students({ classId: second.id })).toEqual([[binh.id, second.id]]);
    expect(await students({ unassigned: 'true' })).toEqual([[chi.id, null]]);
    expect(await students({})).toHaveLength(3);
    expect((await admin.api.get(`/courses/${course.id}/lesson-stats`).query({ classId: first.id })).body.data.studentCount).toBe(1);
    const foreign = await createClass(await createCourse());
    for (const path of ['students', 'lessons', 'lesson-stats']) {
      expect((await admin.api.get(`/courses/${course.id}/${path}`).query({ classId: foreign.id })).status).toBe(404);
    }
    const csv = (await admin.api.get(`/courses/${course.id}/students/export?unassigned=true`)).text.trimEnd().split('\r\n');
    expect([csv.length, csv[1]]).toEqual([2, expect.stringContaining(',Chưa xếp lớp,Đang có quyền,')]);
  });

  it('Admin mở một bài cho lớp không cần dạy lớp đó', async () => {
    const res = await open(admin, first);
    expect(res.body.data).toMatchObject({ isOpen: true, openedBy: { id: admin.id } });
    expect([(await view(an)).status, (await view(binh)).status]).toEqual([200, 403]);
    await prisma.lesson.update({ where: { id: lessons[1].id }, data: { isActive: false } });
    expect(result(await open(admin, first, lessons[1]))).toEqual([409, 'LESSON_HIDDEN']);
  });

  it('Admin mở nhiều bài cho nhiều lớp, bỏ qua bài đã mở, có thông báo và nhật ký', async () => {
    await open(lan, first);
    const openAll = (body, user = admin) => user.api.post(`/courses/${course.id}/lessons/open`, body);
    const all = { lessonIds: lessons.map(({ id }) => id), classIds: [first.id, second.id] };
    expect(result(await openAll(all, lan))).toEqual([403, 'FORBIDDEN']);
    const res = await openAll(all);
    expect([res.status, res.body.data]).toEqual([200, { openedCount: 3 }]);
    expect((await openAll(all)).body.data).toEqual({ openedCount: 0 });
    await prisma.courseClass.update({ where: { id: second.id }, data: { status: 'finished' } });
    expect((await admin.api.get(`/courses/${course.id}/lessons`)).body.data[0]).toMatchObject({ openClassCount: 2, openActiveClassCount: 1 });
    expect((await admin.api.get(`/lessons/${lessons[0].id}`)).body.data.classes.map(({ openedBy }) => openedBy.id)).toEqual([lan.id, admin.id]);
    for (const user of [an, binh]) {
      expect((await view(user, lessons[1])).status).toBe(200);
      expect(await prisma.notification.count({ where: { userId: user.id, type: 'lesson_opened' } })).toBe(2);
    }
    expect((await view(chi)).status).toBe(403);
    expect(await prisma.auditLog.count({ where: { courseId: course.id, action: 'lesson_opened' } })).toBe(4);
  });

  it('mở nhiều bài: chặn lớp chưa học, bài ẩn, bài hoặc lớp của khóa khác, danh sách rỗng', async () => {
    const openAll = (body) => admin.api.post(`/courses/${course.id}/lessons/open`, { lessonIds: [lessons[0].id], classIds: [first.id], ...body });
    const other = await createCourse();
    const upcoming = await createClass(course, { status: 'upcoming' });
    const hidden = await createLesson(course, 3, { isActive: false });
    expect(result(await openAll({ classIds: [first.id, upcoming.id] }))).toEqual([409, 'CLASS_NOT_ACTIVE']);
    expect(result(await openAll({ lessonIds: [lessons[0].id, hidden.id] }))).toEqual([409, 'LESSON_HIDDEN']);
    for (const body of [{ lessonIds: [(await createLesson(other)).id] }, { classIds: [(await createClass(other)).id] }, { lessonIds: [] }, { classIds: [] }]) {
      expect((await openAll(body)).status).toBe(400);
    }
    expect(await prisma.classLesson.count({ where: { lesson: { courseId: course.id } } })).toBe(0);
  });

  it('tiến trình học sinh theo bài: đúng lớp, lọc trạng thái, kèm bài đang học tới', async () => {
    await open(lan, first);
    await view(an);
    const list = async (user, query = {}) => (await user.api.get(`/lessons/${lessons[0].id}/students`).query(query)).body;
    expect((await list(lan)).data).toEqual([
      expect.objectContaining({ student: expect.objectContaining({ id: an.id }), class: { id: first.id, name: 'Lớp 1' }, isOpen: true, firstViewedAt: expect.any(String), completedAt: null, attemptCount: 0, best: null }),
    ]);
    await an.api.post(attemptsPath(), answersFor([question]));
    const done = await list(admin, { state: 'completed' });
    expect([done.meta.total, done.data[0].best, done.data[0].attemptCount]).toEqual([1, { score: 1, maxScore: 1, pendingCount: 0 }, 1]);
    expect((await list(admin, { state: 'not_started' })).data.map(({ student }) => student.id).sort()).toEqual([binh.id, chi.id].sort());
    expect((await list(admin, { classId: second.id })).data.map(({ student, isOpen }) => [student.id, isOpen])).toEqual([[binh.id, false]]);
    expect((await an.api.get(`/lessons/${lessons[0].id}/students`)).status).toBe(403);
    expect((await lan.api.get(`/lessons/${lessons[0].id}/students`).query({ classId: second.id })).status).toBe(403);
    const rows = (await lan.api.get(`/courses/${course.id}/students`)).body.data;
    expect(rows[0].latestLesson).toEqual({ id: lessons[0].id, title: 'Bài 1', position: 1 });
  });

  it('Admin tìm lớp toàn hệ thống theo tên, trạng thái, khóa và việc còn thiếu', async () => {
    const bare = await createClass(course, { name: 'Lớp chờ', status: 'upcoming' });
    const find = async (query) => (await admin.api.get('/classes').query({ courseId: course.id, ...query })).body;
    expect((await find({})).data.map(({ name }) => name)).toEqual(['Lớp 1', 'Lớp 2', 'Lớp chờ']);
    const paged = await find({ page: 2, pageSize: 2 });
    expect([paged.meta, paged.data.map(({ id }) => id)]).toEqual([{ page: 2, pageSize: 2, total: 3 }, [bare.id]]);
    expect((await find({ status: 'active' })).meta.total).toBe(2);
    expect((await find({ q: 'chờ' })).data.map(({ id }) => id)).toEqual([bare.id]);
    expect((await find({ needs: 'teacher' })).data.map(({ id }) => id)).toEqual([bare.id]);
    expect((await find({ needs: 'schedule' })).meta.total).toBe(3);
    expect((await lan.api.get('/classes')).status).toBe(403);
  });

  it('chỉ lớp đang học mới mở được bài; lớp đã kết thúc vẫn xem lại bài đã mở', async () => {
    await open(lan, first);
    for (const status of ['upcoming', 'finished']) {
      await admin.api.patch(`/classes/${first.id}`, { status });
      expect(result(await open(lan, first, lessons[1]))).toEqual([409, 'CLASS_NOT_ACTIVE']);
    }
    expect((await view(an)).status).toBe(200);
    expect((await an.api.post(attemptsPath(), answersFor([question]))).status).toBe(201);
    expect(result(await view(an, lessons[1]))).toEqual([403, 'LESSON_NOT_OPEN']);
    expect((await an.api.get('/dashboard')).body.data.courses[0].class).toMatchObject({ name: 'Lớp 1', status: 'finished' });
  });

  it('bài và lớp phải cùng khóa', async () => {
    const other = await createCourse();
    const foreign = await createLesson(other);
    expect((await open(lan, first, foreign)).status).toBe(403);
    await assign(other, lan);
    expect((await open(lan, first, foreign)).status).toBe(404);
    expect((await admin.api.post(closePath(foreign, first.id))).status).toBe(404);
    expect((await open(lan, { id: MISSING_ID })).status).toBe(404);
  });
});
