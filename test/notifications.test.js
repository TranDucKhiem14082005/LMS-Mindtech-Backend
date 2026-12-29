import { beforeEach, describe, expect, it } from 'vitest';
import {
  MISSING_ID, answersFor, assign, createClass, createCourse, createLesson, createQuestion, createUser, defaultClass, enroll, guest,
  opened, openFor, openPath, prisma, resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();

let admin, teacher, student, course;
beforeEach(async () => {
  [admin, teacher, student, course] = await Promise.all([
    createUser('admin'), createUser('teacher'), createUser('student'), createCourse(),
  ]);
});

const listOf = async (user, query = '') => (await user.api.get(`/notifications${query}`)).body.data;
const typesOf = async (user) => (await listOf(user)).map(({ type }) => type);
const unreadOf = async (user) => (await user.api.get('/notifications/unread-count')).body.data.count;

describe('tạo thông báo', () => {
  it('cấp quyền: chỉ báo đúng người được cấp', async () => {
    const enrollment = await enroll(course, student, 'pending');
    await admin.api.patch(`/enrollments/${enrollment.id}`, { status: 'confirmed' });
    expect(await typesOf(student)).toEqual([]);
    await admin.api.patch(`/enrollments/${enrollment.id}`, { status: 'granted' });
    await admin.api.post(`/courses/${course.id}/teachers`, { teacherId: teacher.id });
    for (const user of [student, teacher]) {
      expect(await listOf(user)).toMatchObject([{ type: 'course_granted', course: { id: course.id }, readAt: null }]);
    }
    expect(await typesOf(admin)).toEqual([]);
  });

  it('mở bài: báo học sinh đang có quyền, mở lại không báo thêm', async () => {
    const [revoked, pending] = await Promise.all([createUser('student'), createUser('student')]);
    const lesson = await createLesson(course);
    await Promise.all([
      assign(course, teacher), enroll(course, student), enroll(course, revoked, 'revoked'), enroll(course, pending, 'pending'),
    ]);
    await teacher.api.post(openPath(lesson));
    await teacher.api.post(openPath(lesson));
    expect(await listOf(student)).toMatchObject([{ type: 'lesson_opened', lesson: { id: lesson.id, title: lesson.title } }]);
    expect(await typesOf(revoked)).toEqual([]);
    expect(await typesOf(pending)).toEqual([]);
  });

  it('hoàn thành bài: báo giáo viên đang phụ trách một lần, kể cả khi làm lại', async () => {
    const former = await createUser('teacher');
    const lesson = await createLesson(course, 1, opened);
    const question = await createQuestion(lesson);
    await Promise.all([assign(course, teacher), enroll(course, student)]);
    await prisma.courseTeacher.create({ data: { courseId: course.id, teacherId: former.id, revokedAt: new Date() } });
    await student.api.get(`/lessons/${lesson.id}`);
    expect(await typesOf(teacher)).toEqual([]);
    await student.api.post(`/lessons/${lesson.id}/attempts`, answersFor([question]));
    await student.api.post(`/lessons/${lesson.id}/attempts`, answersFor([question]));
    expect(await listOf(teacher)).toMatchObject([{ type: 'lesson_completed', actor: { id: student.id } }]);
    expect(await typesOf(former)).toEqual([]);
  });

  it('hoàn thành khi đã xem: báo lúc xem và lúc Admin bật tùy chọn sau', async () => {
    const [onView, later] = await Promise.all([
      createLesson(course, 1, { ...opened, completeOnView: true }), createLesson(course, 2, opened),
    ]);
    await Promise.all([assign(course, teacher), enroll(course, student)]);
    await student.api.get(`/lessons/${onView.id}`);
    await student.api.get(`/lessons/${onView.id}`);
    await student.api.get(`/lessons/${later.id}`);
    expect(await typesOf(teacher)).toEqual(['lesson_completed']);
    await admin.api.patch(`/lessons/${later.id}`, { completeOnView: true });
    expect(await typesOf(teacher)).toEqual(['lesson_completed', 'lesson_completed']);
  });

  it('mở bài, hoàn thành, nội dung mới: chỉ đến học sinh và giáo viên của đúng lớp', async () => {
    const [first, second, third] = [await defaultClass(course), await createClass(course), await createClass(course)];
    const [otherTeacher, otherStudent, unassigned] = [await createUser('teacher'), await createUser('student'), await createUser('student')];
    await assign(course, teacher, first);
    await assign(course, otherTeacher, second);
    await enroll(course, student, 'granted', first);
    await enroll(course, otherStudent, 'granted', second);
    await prisma.enrollment.create({ data: { courseId: course.id, studentId: unassigned.id, status: 'granted', grantedAt: new Date() } });
    const lesson = await createLesson(course, 1, { completeOnView: true });
    await openFor(third, lesson);

    expect((await teacher.api.post(openPath(lesson, first.id))).status).toBe(200);
    await admin.api.post(`/lessons/${lesson.id}/assets`, { type: 'video_link', externalUrl: 'https://vimeo.com/1', name: 'Video' });
    await student.api.get(`/lessons/${lesson.id}`);
    expect((await typesOf(student)).sort()).toEqual(['content_added', 'lesson_opened']);
    expect(await listOf(teacher)).toMatchObject([{ type: 'lesson_completed', actor: { id: student.id } }]);
    for (const user of [otherStudent, unassigned, otherTeacher]) expect(await typesOf(user)).toEqual([]);
  });

  it('không báo hoàn thành của học sinh đã rời khóa', async () => {
    const lesson = await createLesson(course, 1, opened);
    await assign(course, teacher);
    const enrollment = await enroll(course, student);
    await student.api.get(`/lessons/${lesson.id}`);
    await admin.api.patch(`/enrollments/${enrollment.id}`, { status: 'revoked' });
    await admin.api.patch(`/lessons/${lesson.id}`, { completeOnView: true });
    expect(await typesOf(teacher)).toEqual([]);
  });

  it('nội dung mới: chỉ báo khi bài đã mở, gộp khi chưa đọc', async () => {
    const [open, closed] = await Promise.all([createLesson(course, 1, opened), createLesson(course, 2)]);
    await enroll(course, student);
    const add = (lesson) =>
      admin.api.post(`/lessons/${lesson.id}/assets`, { type: 'video_link', externalUrl: 'https://vimeo.com/1', name: 'Video' });
    await add(closed);
    await add(open);
    await add(open);
    expect(await listOf(student)).toMatchObject([{ type: 'content_added', lesson: { id: open.id } }]);
    await student.api.post('/notifications/read-all');
    await add(open);
    expect(await typesOf(student)).toHaveLength(2);
  });

  it('tắt loại thông báo nào thì không nhận loại đó', async () => {
    await student.api.patch('/me/settings', { mutedNotifications: ['lesson_opened'] });
    const lesson = await createLesson(course);
    await Promise.all([assign(course, teacher), enroll(course, student)]);
    await teacher.api.post(openPath(lesson));
    expect(await typesOf(student)).toEqual([]);
  });
});

describe('đọc và xóa thông báo', () => {
  it('đánh dấu đọc, lọc chưa đọc, xóa, chỉ trên thông báo của mình', async () => {
    const other = await createUser('student');
    const [first, second] = await prisma.notification.createManyAndReturn({
      data: [1, 2].map(() => ({ userId: student.id, type: 'course_granted', courseId: course.id })),
    });
    expect(await unreadOf(student)).toBe(2);
    expect((await other.api.post(`/notifications/${first.id}/read`)).status).toBe(404);
    expect((await other.api.delete(`/notifications/${first.id}`)).status).toBe(404);
    await other.api.post('/notifications/read-all');
    await other.api.delete('/notifications/read');
    expect(await unreadOf(student)).toBe(2);

    expect((await student.api.post(`/notifications/${first.id}/read`)).body.data.readAt).toBeTruthy();
    expect((await listOf(student, '?unread=true')).map(({ id }) => id)).toEqual([second.id]);
    expect((await student.api.delete('/notifications/read')).status).toBe(204);
    expect((await student.api.delete(`/notifications/${second.id}`)).status).toBe(204);
    expect(await listOf(student)).toEqual([]);
    expect((await student.api.delete(`/notifications/${MISSING_ID}`)).status).toBe(404);
    expect((await guest.get('/notifications')).status).toBe(401);
  });

  it('hỏi số thông báo không kéo dài phiên', async () => {
    const lastSeenAt = new Date(Date.now() - 30 * 60_000);
    const seenAt = async () => (await prisma.session.findFirst({ where: { userId: student.id } })).lastSeenAt;
    await prisma.session.updateMany({ where: { userId: student.id }, data: { lastSeenAt } });
    expect(await unreadOf(student)).toBe(0);
    expect(await seenAt()).toEqual(lastSeenAt);
    await student.api.get('/notifications');
    expect((await seenAt()).getTime()).toBeGreaterThan(lastSeenAt.getTime());

    await prisma.session.updateMany({ where: { userId: student.id }, data: { lastSeenAt: new Date(0) } });
    expect((await student.api.get('/notifications/unread-count')).status).toBe(401);
  });
});
