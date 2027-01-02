import { prisma } from '../../libraries/prisma.js';

const EMPTY = { lessonCount: 0, openedLessonCount: 0, studentCount: 0, completedCount: 0, averageBest: null };

export async function getClassStats(classIds) {
  const rows = await prisma.$queryRaw`
    WITH granted AS (
      SELECT e.class_id, e.course_id, e.student_id FROM enrollments e
      JOIN users u ON u.id = e.student_id AND u.role = 'student'
      WHERE e.status = 'granted' AND e.class_id = ANY(${classIds}::uuid[])
    )
    SELECT k.id,
      (SELECT count(*)::int FROM lessons l WHERE l.course_id = k.course_id AND l.is_active) AS "lessonCount",
      (SELECT count(*)::int FROM class_lessons cl JOIN lessons l ON l.id = cl.lesson_id AND l.is_active
        WHERE cl.class_id = k.id) AS "openedLessonCount",
      (SELECT count(*)::int FROM granted g WHERE g.class_id = k.id) AS "studentCount",
      (SELECT count(*)::int FROM granted g
        JOIN lessons l ON l.course_id = g.course_id AND l.is_active
        JOIN lesson_progress p ON p.lesson_id = l.id AND p.user_id = g.student_id
        WHERE g.class_id = k.id AND p.completed_at IS NOT NULL) AS "completedCount",
      (SELECT avg(percent)::float FROM (
        SELECT max(a.score * 100.0 / a.max_score) FILTER (WHERE a.pending_count = 0) AS percent FROM granted g
        JOIN lessons l ON l.course_id = g.course_id AND l.is_active
        JOIN quiz_attempts a ON a.lesson_id = l.id AND a.user_id = g.student_id
        WHERE g.class_id = k.id GROUP BY a.lesson_id, a.user_id) best) AS "averageBest"
    FROM classes k WHERE k.id = ANY(${classIds}::uuid[])`;
  const stats = new Map(rows.map(({ id, ...row }) => [id, row]));
  return (classId) => stats.get(classId) ?? EMPTY;
}
