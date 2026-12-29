import { prisma } from '../../libraries/prisma.js';

const EMPTY = { lessonCount: 0, openedLessonCount: 0, studentCount: 0 };

export async function getCourseStats(courseIds) {
  const rows = await prisma.$queryRaw`
    SELECT c.id,
      (SELECT count(*)::int FROM lessons l WHERE l.course_id = c.id AND l.is_active) AS "lessonCount",
      (SELECT count(*)::int FROM lessons l
        WHERE l.course_id = c.id AND l.is_active AND l.opened_at IS NOT NULL) AS "openedLessonCount",
      (SELECT count(*)::int FROM enrollments e JOIN users u ON u.id = e.student_id AND u.role = 'student'
        WHERE e.course_id = c.id AND e.status = 'granted') AS "studentCount"
    FROM courses c WHERE c.id = ANY(${courseIds}::uuid[])`;
  const stats = new Map(rows.map(({ id, ...row }) => [id, row]));
  return (courseId) => stats.get(courseId) ?? EMPTY;
}

export const listCategories = async () => {
  const rows = await prisma.course.findMany({
    where: { category: { not: null } },
    distinct: ['category'],
    select: { category: true },
    orderBy: { category: 'asc' },
  });
  return rows.map((row) => row.category);
};
