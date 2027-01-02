import { Prisma } from '@prisma/client';

const { sql } = Prisma;

const activeStudents = (courseId, condition = sql`TRUE`) => sql`u.role = 'student' AND EXISTS (
  SELECT 1 FROM enrollments e JOIN courses c ON c.id = e.course_id
  WHERE e.course_id = ${courseId}::uuid AND e.student_id = u.id AND e.status = 'granted' AND c.status = 'active' AND ${condition})`;

const insert = (tx, { type, courseId, lessonId = null }, recipients) => tx.$executeRaw`
  INSERT INTO notifications (user_id, type, course_id, lesson_id, created_at)
  SELECT u.id, ${type}::notification_type, ${courseId}::uuid, ${lessonId}::uuid, ${new Date()}
  FROM users u
  WHERE NOT COALESCE(u.settings->'mutedNotifications', '[]'::jsonb) @> to_jsonb(${type}::text) AND ${recipients}`;

export const notifyStudentGranted = (tx, { courseId, studentId }) =>
  insert(tx, { type: 'course_granted', courseId }, sql`u.id = ${studentId}::uuid AND ${activeStudents(courseId)}`);

export const notifyTeacherAssigned = (tx, { courseId, teacherId }) =>
  insert(tx, { type: 'course_granted', courseId }, sql`u.id = ${teacherId}::uuid`);

export const notifyLessonOpened = (tx, { courseId, lessonId, classId }) =>
  insert(tx, { type: 'lesson_opened', courseId, lessonId }, activeStudents(courseId, sql`e.class_id = ${classId}::uuid`));

export const notifyEssayGraded = (tx, { lessonId, userId }) => tx.$executeRaw`
  INSERT INTO notifications (user_id, type, course_id, lesson_id, created_at)
  SELECT u.id, 'essay_graded', l.course_id, l.id, ${new Date()}
  FROM users u
  JOIN lessons l ON l.id = ${lessonId}::uuid
  JOIN courses c ON c.id = l.course_id AND c.status = 'active'
  JOIN enrollments e ON e.course_id = c.id AND e.student_id = u.id AND e.status = 'granted'
  WHERE u.id = ${userId}::uuid AND u.role = 'student'
    AND NOT COALESCE(u.settings->'mutedNotifications', '[]'::jsonb) @> to_jsonb('essay_graded'::text)`;

// Tải nhiều tệp liên tiếp chỉ báo một lần, cho tới khi học sinh đọc thông báo trước đó.
export const notifyContentAdded = (tx, { id, courseId }) =>
  insert(
    tx,
    { type: 'content_added', courseId, lessonId: id },
    sql`${activeStudents(
      courseId,
      sql`EXISTS (SELECT 1 FROM class_lessons cl WHERE cl.class_id = e.class_id AND cl.lesson_id = ${id}::uuid)`,
    )} AND NOT EXISTS (
      SELECT 1 FROM notifications n
      WHERE n.user_id = u.id AND n.lesson_id = ${id}::uuid AND n.type = 'content_added' AND n.read_at IS NULL)`,
  );

export const notifyLessonCompleted = (tx, lessonId, studentIds) => tx.$executeRaw`
  INSERT INTO notifications (user_id, type, course_id, lesson_id, actor_id, created_at)
  SELECT u.id, 'lesson_completed', l.course_id, l.id, e.student_id, ${new Date()}
  FROM lessons l
  JOIN enrollments e ON e.course_id = l.course_id AND e.student_id = ANY(${studentIds}::uuid[]) AND e.status = 'granted'
  JOIN class_teachers t ON t.class_id = e.class_id
  JOIN users u ON u.id = t.teacher_id AND u.role = 'teacher'
  WHERE l.id = ${lessonId}::uuid
    AND NOT COALESCE(u.settings->'mutedNotifications', '[]'::jsonb) @> to_jsonb('lesson_completed'::text)`;
