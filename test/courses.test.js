import { beforeAll, describe, expect, it } from 'vitest';
import {
  assign,
  createCourse,
  createLesson,
  createQuestion,
  createUser,
  enroll,
  guest,
  opened,
  prisma,
  resetDatabaseHooks,
  unique,
} from './helpers/api.js';

resetDatabaseHooks();
let admin;
beforeAll(async () => {
  admin = await createUser('admin');
});

const COURSE_KEYS = [
  'id', 'code', 'name', 'programId', 'program', 'category', 'position', 'level', 'gradeFrom', 'gradeTo', 'previousId', 'previous',
  'description', 'objectives', 'audience', 'prerequisites', 'overview', 'status', 'isPublic', 'hasThumbnail', 'lessonCount',
  'sessionCount', 'sessionMinutes', 'curriculum',
  'createdAt', 'updatedAt',
];
const ADMIN_KEYS = ['studentCount', 'classCount', 'activeClassCount', 'classesWithoutTeacher', 'unassignedCount'];
const INTERNAL_KEYS = ['programId', 'program', 'position', 'previousId', 'previous', 'status', 'isPublic', 'createdAt', 'updatedAt'];

describe('khóa học', () => {
  it('tạo, sửa và chặn trùng mã', async () => {
    const created = await admin.api.post('/courses', { code: 'Alpha-A', name: 'Robotics Alpha A' });
    expect(created.status).toBe(201);
    expect(Object.keys(created.body.data).sort()).toEqual([...COURSE_KEYS, ...ADMIN_KEYS].sort());
    expect(created.body.data).toMatchObject({ status: 'draft', isPublic: false, category: null, description: '' });

    const duplicate = await admin.api.post('/courses', { code: 'alpha-a', name: 'Khác' });
    expect([duplicate.status, duplicate.body.error.code, duplicate.body.error.details]).toEqual([
      409, 'CONFLICT', [{ field: 'code', message: 'Mã khóa học đã tồn tại.' }],
    ]);
    const other = await createCourse();
    expect((await admin.api.patch(`/courses/${other.id}`, { code: 'ALPHA-A' })).status).toBe(409);

    const updated = await admin.api.patch(`/courses/${created.body.data.id}`, { status: 'active', level: 'basic' });
    expect(updated.body.data).toMatchObject({ status: 'active', level: 'basic', name: 'Robotics Alpha A' });
    expect((await admin.api.post('/courses', { code: 'có dấu', name: '' })).body.error.details).toHaveLength(2);
    expect((await admin.api.patch(`/courses/${other.id}`, { status: 'xoa' })).status).toBe(400);
  });

  it('khung chương trình: lưu, đọc ở trang chi tiết, không kèm trong danh sách, chặn dữ liệu sai', async () => {
    const course = await createCourse({ isPublic: true });
    const nhom = { fromSession: 1, toSession: 2, title: 'Làm quen', content: 'Giao diện', output: 'Hoạt cảnh' };
    const curriculum = { outcomes: ['Biết kéo thả lệnh'], modules: [nhom], foundation: 'Tư duy', nextSteps: 'Nâng cao' };
    const save = (body) => admin.api.patch(`/courses/${course.id}`, body);
    expect((await save({ sessionCount: 20, sessionMinutes: 90, curriculum })).body.data).toMatchObject({ sessionCount: 20, sessionMinutes: 90, curriculum });
    expect((await save({ name: 'Tên mới' })).body.data.curriculum).toEqual(curriculum);
    expect((await guest.get(`/public/courses/${course.id}`)).body.data).toMatchObject({ sessionCount: 20, curriculum });

    for (const [api, path] of [[admin.api, '/courses'], [guest, '/public/courses']]) {
      const [item] = (await api.get(path).query({ q: course.code })).body.data;
      expect(item).toMatchObject({ id: course.id, sessionCount: 20 });
      expect(item).not.toHaveProperty('curriculum');
    }
    const fieldOf = async (body) => {
      const res = await save(body);
      return [res.status, res.body.error?.details[0].field];
    };
    expect(await fieldOf({ sessionCount: 0 })).toEqual([400, 'sessionCount']);
    expect(await fieldOf({ curriculum: { modules: [{ ...nhom, toSession: 0 }] } })).toEqual([400, 'curriculum.modules.0.toSession']);
    expect(await fieldOf({ curriculum: { modules: [{ ...nhom, fromSession: 3 }] } })).toEqual([400, 'curriculum.modules.0.toSession']);
    expect(await fieldOf({ curriculum: { outcomes: [' '] } })).toEqual([400, 'curriculum.outcomes.0']);
    const student = await createUser('student');
    expect((await student.api.patch(`/courses/${course.id}`, { curriculum })).status).toBe(403);
  });

  it('mỗi vai trò chỉ thấy khóa được cấp quyền, kèm số liệu đúng', async () => {
    const tag = unique('scope');
    const [mine, foreign, inactive] = await Promise.all([
      createCourse({ name: `A ${tag}` }),
      createCourse({ name: `B ${tag}` }),
      createCourse({ name: `C ${tag}`, status: 'inactive' }),
    ]);
    const [teacher, student] = [await createUser('teacher'), await createUser('student')];
    await Promise.all([assign(mine, teacher), assign(inactive, teacher)]);
    await Promise.all([enroll(mine, student), enroll(inactive, student), enroll(foreign, student, 'pending')]);
    const lesson = await createLesson(mine, 1, opened);
    await createLesson(mine, 2);
    await createLesson(mine, 3, { ...opened, isActive: false });
    await prisma.lessonProgress.create({ data: { lessonId: lesson.id, userId: student.id, completedAt: new Date() } });

    const names = async (user, query = {}) =>
      (await user.api.get('/courses').query({ q: tag, sort: 'name', ...query })).body.data.map((item) => item.name[0]);
    expect(await names(admin)).toEqual(['A', 'B', 'C']);
    expect(await names(teacher)).toEqual(['A', 'C']);
    expect(await names(student)).toEqual(['A']);
    expect(await names(student, { status: 'inactive' })).toEqual([]);
    expect(await names(admin, { status: 'inactive' })).toEqual(['C']);
    expect((await admin.api.get('/courses').query({ q: mine.code.toLowerCase() })).body.meta.total).toBe(1);

    const forStudent = (await student.api.get(`/courses/${mine.id}`)).body.data;
    expect(forStudent.progress).toEqual({ totalLessons: 2, openedLessons: 1, completedLessons: 1, completionPercent: 50 });
    expect([forStudent.openedLessonCount, forStudent.class]).toEqual([
      1, { name: 'Lớp mặc định', status: 'active', teachers: [teacher.fullName] },
    ]);
    for (const key of ADMIN_KEYS) expect(forStudent).not.toHaveProperty(key);
    const forTeacher = (await teacher.api.get(`/courses/${mine.id}`)).body.data;
    expect(forTeacher).toMatchObject({ lessonCount: 2, studentCount: 1, classCount: 1, activeClassCount: 1, unassignedCount: 0 });
    expect(forTeacher).not.toHaveProperty('progress');
  });

  it('khách chỉ thấy khóa công khai đang hoạt động, chỉ các trường công khai', async () => {
    const tag = unique('public');
    const visible = await createCourse({ name: tag, isPublic: true });
    const hidden = [
      await createCourse({ name: tag, isPublic: false }),
      await createCourse({ name: tag, isPublic: true, status: 'draft' }),
      await createCourse({ name: tag, isPublic: true, status: 'inactive' }),
    ];
    const list = await guest.get('/public/courses').query({ q: tag.toUpperCase() });
    expect(list.body.data.map((item) => item.id)).toEqual([visible.id]);
    const detail = await guest.get(`/public/courses/${visible.id}`);
    expect(detail.body.data).toEqual({ ...list.body.data[0], curriculum: null });
    expect(Object.keys(detail.body.data).sort()).toEqual(
      COURSE_KEYS.filter((key) => !INTERNAL_KEYS.includes(key)).sort(),
    );
    for (const course of hidden) expect((await guest.get(`/public/courses/${course.id}`)).status).toBe(404);
    expect((await guest.get(`/public/courses/${visible.id}/thumbnail`)).status).toBe(404);
  });
});

describe('lộ trình', () => {
  it('danh sách theo thứ tự, không kèm nội dung, ẩn bài ngừng dùng với người không phải Admin', async () => {
    const course = await createCourse();
    const [teacher, student] = [await createUser('teacher'), await createUser('student')];
    await assign(course, teacher);
    await enroll(course, student);
    await createLesson(course, 2);
    const first = await createLesson(course, 1, { ...opened, openedById: teacher.id });
    await createLesson(course, 3, { isActive: false });
    await createQuestion(first);

    const list = async (user, query = {}) => (await user.api.get(`/courses/${course.id}/lessons`).query(query)).body.data;
    const forStudent = await list(student);
    expect(forStudent.map((item) => [item.title, item.status, item.hasQuiz])).toEqual([
      ['Bài 1', 'open', true],
      ['Bài 2', 'locked', false],
    ]);
    expect(Object.keys(forStudent[0]).sort()).toEqual(
      ['id', 'courseId', 'title', 'position', 'isOpen', 'openedAt', 'hasQuiz', 'status', 'completedAt'].sort(),
    );
    expect(await list(teacher)).toHaveLength(2);
    const forAdmin = await list(admin);
    expect(forAdmin).toHaveLength(3);
    expect(forAdmin[0]).toMatchObject({ isActive: true, completeOnView: false, isOpen: true, openClassCount: 1, openedAt: null, openedBy: null });
    expect((await list(admin, { classId: course.id }))[0]).toMatchObject({
      openedAt: opened.openedAt.toISOString(), openedBy: { id: teacher.id, fullName: teacher.fullName },
    });
    expect(JSON.stringify([forStudent, forAdmin])).not.toContain('Nội dung');
  });

  it('soạn và xem lại bài', async () => {
    const course = await createCourse();
    const created = await admin.api.post(`/courses/${course.id}/lessons`, { title: 'Bài mới', content: '# <script>' });
    expect([created.status, created.body.data.position]).toEqual([201, 1]);
    const { id } = created.body.data;
    const updated = await admin.api.patch(`/lessons/${id}`, { practiceGuide: 'Làm robot', completeOnView: true });
    expect(updated.body.data).toMatchObject({
      title: 'Bài mới', content: '# <script>', practiceGuide: 'Làm robot', completeOnView: true, assets: [], courseName: course.name,
    });
    expect((await admin.api.post(`/courses/${course.id}/lessons`, { title: '' })).status).toBe(400);
    expect((await admin.api.patch(`/lessons/${id}`, { isActive: 'yes' })).status).toBe(400);
  });

  it('thêm và sắp xếp đồng thời không gây trùng hoặc mất vị trí', async () => {
    const course = await createCourse();
    const add = (title) => admin.api.post(`/courses/${course.id}/lessons`, { title });
    const created = await Promise.all(Array.from({ length: 8 }, (_, index) => add(`Bài ${index}`)));
    expect(created.every((res) => res.status === 201)).toBe(true);
    const ids = created.map((res) => res.body.data.id);

    const reorder = (lessonIds) => admin.api.put(`/courses/${course.id}/lessons/order`, { lessonIds });
    const reversed = [...ids].reverse();
    const single = await reorder(reversed);
    expect(single.body.data.map((item) => item.id)).toEqual(reversed);

    const results = await Promise.all([reorder(ids), reorder(reversed), reorder(ids), add('Chen ngang'), reorder(reversed)]);
    expect(results.every((res) => [200, 201, 400].includes(res.status))).toBe(true);
    const lessons = await prisma.lesson.findMany({ where: { courseId: course.id }, orderBy: { position: 'asc' } });
    expect(lessons.map((lesson) => lesson.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const order = lessons.slice(0, 8).map((lesson) => lesson.id);
    expect([ids, reversed]).toContainEqual(order);
  });

  it('danh sách sắp xếp thiếu, thừa, trùng hoặc của khóa khác bị từ chối', async () => {
    const [course, other] = [await createCourse(), await createCourse()];
    const [a, b] = [await createLesson(course, 1), await createLesson(course, 2)];
    const foreign = await createLesson(other, 1);
    for (const lessonIds of [[a.id], [a.id, a.id], [a.id, foreign.id], [a.id, b.id, foreign.id], [], ['x']]) {
      expect((await admin.api.put(`/courses/${course.id}/lessons/order`, { lessonIds })).status).toBe(400);
    }
  });
});
