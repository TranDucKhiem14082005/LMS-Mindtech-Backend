import { Prisma } from '@prisma/client';
import { escapeLike } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';

const { sql, join, empty } = Prisma;

export async function countCompletedLessons(studentId, courseIds) {
  const rows = await prisma.$queryRaw`
    SELECT l.course_id, count(*)::int AS completed
    FROM lesson_progress p JOIN lessons l ON l.id = p.lesson_id AND l.is_active
    WHERE p.user_id = ${studentId}::uuid AND p.completed_at IS NOT NULL
      AND l.course_id = ANY(${courseIds}::uuid[])
    GROUP BY l.course_id`;
  const counts = new Map(rows.map((row) => [row.course_id, row.completed]));
  return (courseId) => counts.get(courseId) ?? 0;
}

const FILTERS = {
  not_started: sql`completed = 0`,
  in_progress: sql`completed > 0 AND completed < total`,
  completed: sql`total > 0 AND completed = total`,
};
const SORTS = {
  name: sql`full_name ASC`,
  '-name': sql`full_name DESC`,
  createdAt: sql`created_at ASC`,
  '-createdAt': sql`created_at DESC`,
};

// classIds: null là mọi lớp; unassigned: chỉ học sinh chưa xếp lớp.
const inClasses = (classIds) => (classIds ? sql`AND e.class_id = ANY(${classIds}::uuid[])` : empty);

export async function findCourseStudents(courseId, { q, classIds, unassigned, progress, sort, page, pageSize, includeRevoked }) {
  const statuses = includeRevoked ? ['granted', 'revoked'] : ['granted'];
  const pattern = q && `%${escapeLike(q)}%`;
  const search = q
    ? sql`AND (u.full_name ILIKE ${pattern} OR u.email ILIKE ${pattern} OR u.username ILIKE ${pattern})`
    : empty;
  const classFilter = unassigned ? sql`AND e.class_id IS NULL` : inClasses(classIds);
  const students = sql`
    WITH students AS (
      SELECT u.id, u.full_name, u.email, u.username, e.created_at, e.status::text AS status, e.id AS enrollment_id,
        k.id AS class_id, k.name AS class_name, k.status::text AS class_status,
        (SELECT count(*)::int FROM class_lessons cl JOIN lessons l ON l.id = cl.lesson_id AND l.is_active
          WHERE cl.class_id = e.class_id) AS opened,
        (SELECT count(*)::int FROM lessons l WHERE l.course_id = e.course_id AND l.is_active) AS total,
        (SELECT count(*)::int FROM lesson_progress p JOIN lessons l ON l.id = p.lesson_id
          WHERE p.user_id = u.id AND p.completed_at IS NOT NULL
            AND l.course_id = e.course_id AND l.is_active) AS completed
      FROM enrollments e JOIN users u ON u.id = e.student_id AND u.role = 'student'
      LEFT JOIN classes k ON k.id = e.class_id
      WHERE e.course_id = ${courseId}::uuid AND e.status::text IN (${join(statuses)}) ${classFilter} ${search}
    )`;
  const range = pageSize ? sql`LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}` : empty;
  const filter = progress ? sql`WHERE ${FILTERS[progress]}` : empty;

  const [rows, [{ total }]] = await Promise.all([
    prisma.$queryRaw`${students}
      SELECT s.*, (
        SELECT avg(best) FROM (
          SELECT max(a.score * 100.0 / a.max_score) AS best
          FROM quiz_attempts a JOIN lessons l ON l.id = a.lesson_id
          WHERE a.user_id = s.id AND l.course_id = ${courseId}::uuid AND l.is_active
          GROUP BY a.lesson_id
        ) scores
      )::float AS average_best
      FROM students s ${filter}
      ORDER BY ${SORTS[sort]}, id ${range}`,
    prisma.$queryRaw`${students} SELECT count(*)::int AS total FROM students ${filter}`,
  ]);
  return { rows, total };
}

export const findBestAttempts = (studentId, courseId) => prisma.$queryRaw`
  SELECT DISTINCT ON (a.lesson_id) a.lesson_id AS "lessonId", a.id, a.score, a.max_score AS "maxScore",
    a.correct_count AS "correctCount", a.total_count AS "totalCount", a.submitted_at AS "submittedAt",
    count(*) OVER (PARTITION BY a.lesson_id)::int AS "attemptCount"
  FROM quiz_attempts a JOIN lessons l ON l.id = a.lesson_id
  WHERE a.user_id = ${studentId}::uuid AND l.course_id = ${courseId}::uuid
  ORDER BY a.lesson_id, a.score::numeric / a.max_score DESC, a.submitted_at DESC, a.id DESC`;

const grantedStudents = sql`
  SELECT e.course_id, e.student_id FROM enrollments e
  JOIN users u ON u.id = e.student_id AND u.role = 'student'
  WHERE e.status = 'granted'`;

export const countGrantedStudents = async (courseId, classIds) => {
  const [{ total }] = await prisma.$queryRaw`
    SELECT count(*)::int AS total FROM (${grantedStudents} AND e.course_id = ${courseId}::uuid ${inClasses(classIds)}) g`;
  return total;
};

export const findLessonStats = (courseId, classIds) => prisma.$queryRaw`
  WITH granted AS (${grantedStudents} AND e.course_id = ${courseId}::uuid ${inClasses(classIds)}),
  best AS (
    SELECT a.lesson_id, a.user_id, max(a.score * 100.0 / a.max_score) AS percent
    FROM quiz_attempts a JOIN lessons l ON l.id = a.lesson_id AND l.course_id = ${courseId}::uuid
    JOIN granted g ON g.student_id = a.user_id
    GROUP BY a.lesson_id, a.user_id
  )
  SELECT l.id, l.title, l.position, (SELECT count(*)::int FROM class_lessons e WHERE e.lesson_id = l.id ${inClasses(classIds)}) AS "openClassCount",
    EXISTS (SELECT 1 FROM questions q WHERE q.lesson_id = l.id AND q.is_active) AS "hasQuiz",
    (SELECT count(*)::int FROM lesson_progress p JOIN granted g ON g.student_id = p.user_id
      WHERE p.lesson_id = l.id AND p.completed_at IS NOT NULL) AS "completedCount",
    (SELECT count(*)::int FROM best b WHERE b.lesson_id = l.id) AS "attemptedCount",
    (SELECT avg(b.percent)::float FROM best b WHERE b.lesson_id = l.id) AS "averageBestPercent"
  FROM lessons l WHERE l.course_id = ${courseId}::uuid AND l.is_active
  ORDER BY l.position`;

export async function getCourseAverages(courseIds) {
  const rows = await prisma.$queryRaw`
    WITH granted AS (${grantedStudents} AND e.course_id = ANY(${courseIds}::uuid[]))
    SELECT c.id,
      (SELECT count(*)::int FROM granted g
        JOIN lessons l ON l.course_id = g.course_id AND l.is_active
        JOIN lesson_progress p ON p.lesson_id = l.id AND p.user_id = g.student_id
        WHERE g.course_id = c.id AND p.completed_at IS NOT NULL) AS "completedCount",
      (SELECT avg(percent)::float FROM (
        SELECT max(a.score * 100.0 / a.max_score) AS percent FROM granted g
        JOIN lessons l ON l.course_id = g.course_id AND l.is_active
        JOIN quiz_attempts a ON a.lesson_id = l.id AND a.user_id = g.student_id
        WHERE g.course_id = c.id GROUP BY a.lesson_id, a.user_id) best) AS "averageBest"
    FROM courses c WHERE c.id = ANY(${courseIds}::uuid[])`;
  const averages = new Map(rows.map((row) => [row.id, row]));
  return (courseId) => averages.get(courseId) ?? { completedCount: 0, averageBest: null };
}
