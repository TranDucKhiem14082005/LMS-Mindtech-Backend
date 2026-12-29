import { Prisma } from '@prisma/client';

const activeStudents = (courseId) => Prisma.sql`u.role = 'student' AND EXISTS (
  SELECT 1 FROM enrollments e JOIN courses c ON c.id = e.course_id
  WHERE e.course_id = ${courseId}::uuid AND e.student_id = u.id AND e.status = 'granted' AND c.status = 'active')`;

const activeTeachers = (courseId) => Prisma.sql`u.role = 'teacher' AND EXISTS (
  SELECT 1 FROM course_teachers t
  WHERE t.course_id = ${courseId}::uuid AND t.teacher_id = u.id AND t.revoked_at IS NULL)`;

const insert = (tx, { type, courseId, lessonId = null, actorIds = [] }, recipients) => tx.$executeRaw`
  INSERT INTO notifications (user_id, type, course_id, lesson_id, actor_id, created_at)
  SELECT u.id, ${type}::notification_type, ${courseId}::uuid, ${lessonId}::uuid, a.id, ${new Date()}
  FROM users u LEFT JOIN unnest(${actorIds}::uuid[]) AS a(id) ON TRUE
  WHERE NOT COALESCE(u.settings->'mutedNotifications', '[]'::jsonb) @> to_jsonb(${type}::text) AND ${recipients}`;

export const notifyStudentGranted = (tx, { courseId, studentId }) =>
  insert(tx, { type: 'course_granted', courseId }, Prisma.sql`u.id = ${studentId}::uuid AND ${activeStudents(courseId)}`);

export const notifyTeacherAssigned = (tx, { courseId, teacherId }) =>
  insert(tx, { type: 'course_granted', courseId }, Prisma.sql`u.id = ${teacherId}::uuid`);

export const notifyLessonOpened = (tx, { id, courseId }) =>
  insert(tx, { type: 'lesson_opened', courseId, lessonId: id }, activeStudents(courseId));

// Tải nhiều tệp liên tiếp chỉ báo một lần, cho tới khi học sinh đọc thông báo trước đó.
export const notifyContentAdded = (tx, { id, courseId }) =>
  insert(
    tx,
    { type: 'content_added', courseId, lessonId: id },
    Prisma.sql`${activeStudents(courseId)} AND NOT EXISTS (
      SELECT 1 FROM notifications n
      WHERE n.user_id = u.id AND n.lesson_id = ${id}::uuid AND n.type = 'content_added' AND n.read_at IS NULL)`,
  );

export async function notifyLessonCompleted(tx, lessonId, studentIds) {
  if (!studentIds.length) return;
  const { courseId } = await tx.lesson.findUniqueOrThrow({ where: { id: lessonId }, select: { courseId: true } });
  await insert(tx, { type: 'lesson_completed', courseId, lessonId, actorIds: studentIds }, activeTeachers(courseId));
}
