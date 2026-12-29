import { prisma } from '../../libraries/prisma.js';

const EMPTY = { lessonCount: 0, studentCount: 0, classCount: 0, activeClassCount: 0, classesWithoutTeacher: 0, unassignedCount: 0 };

// teacherId: chỉ tính các lớp giáo viên đó dạy.
export async function getCourseStats(courseIds, teacherId = null) {
  const rows = await prisma.$queryRaw`
    WITH visible AS (
      SELECT k.id, k.course_id, k.status FROM classes k
      WHERE k.course_id = ANY(${courseIds}::uuid[]) AND (${teacherId}::uuid IS NULL OR EXISTS (
        SELECT 1 FROM class_teachers t WHERE t.class_id = k.id AND t.teacher_id = ${teacherId}::uuid))
    ), granted AS (
      SELECT e.course_id, e.class_id FROM enrollments e JOIN users u ON u.id = e.student_id AND u.role = 'student'
      WHERE e.course_id = ANY(${courseIds}::uuid[]) AND e.status = 'granted'
    )
    SELECT c.id,
      (SELECT count(*)::int FROM lessons l WHERE l.course_id = c.id AND l.is_active) AS "lessonCount",
      (SELECT count(*)::int FROM granted g WHERE g.course_id = c.id
        AND (${teacherId}::uuid IS NULL OR g.class_id IN (SELECT id FROM visible))) AS "studentCount",
      (SELECT count(*)::int FROM visible v WHERE v.course_id = c.id) AS "classCount",
      (SELECT count(*)::int FROM visible v WHERE v.course_id = c.id AND v.status = 'active') AS "activeClassCount",
      (SELECT count(*)::int FROM visible v WHERE v.course_id = c.id AND v.status <> 'finished' AND NOT EXISTS (
        SELECT 1 FROM class_teachers t JOIN users u ON u.id = t.teacher_id AND u.role = 'teacher'
        WHERE t.class_id = v.id)) AS "classesWithoutTeacher",
      (SELECT count(*)::int FROM granted g WHERE g.course_id = c.id AND g.class_id IS NULL
        AND ${teacherId}::uuid IS NULL) AS "unassignedCount"
    FROM courses c WHERE c.id = ANY(${courseIds}::uuid[])`;
  const stats = new Map(rows.map(({ id, ...row }) => [id, row]));
  return (courseId) => stats.get(courseId) ?? EMPTY;
}

export async function countOpenedLessons(studentId, courseIds) {
  const rows = await prisma.$queryRaw`
    SELECT e.course_id, count(*)::int AS opened
    FROM enrollments e
    JOIN class_lessons cl ON cl.class_id = e.class_id
    JOIN lessons l ON l.id = cl.lesson_id AND l.is_active
    WHERE e.student_id = ${studentId}::uuid AND e.course_id = ANY(${courseIds}::uuid[])
    GROUP BY e.course_id`;
  const counts = new Map(rows.map((row) => [row.course_id, row.opened]));
  return (courseId) => counts.get(courseId) ?? 0;
}

export async function findStudentClasses(studentId, courseIds) {
  const enrollments = await prisma.enrollment.findMany({
    where: { studentId, courseId: { in: courseIds }, classId: { not: null } },
    select: {
      courseId: true,
      class: {
        select: {
          name: true,
          status: true,
          teachers: {
            where: { teacher: { role: 'teacher' } },
            select: { teacher: { select: { fullName: true } } },
            orderBy: { teacher: { fullName: 'asc' } },
          },
        },
      },
    },
  });
  const classes = new Map(
    enrollments.map(({ courseId, class: item }) => [
      courseId,
      { name: item.name, status: item.status, teachers: item.teachers.map(({ teacher }) => teacher.fullName) },
    ]),
  );
  return (courseId) => classes.get(courseId) ?? null;
}
