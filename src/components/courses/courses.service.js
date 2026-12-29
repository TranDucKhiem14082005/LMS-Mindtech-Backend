import { courseScope, findManagedCourseIds, getAccessibleCourse } from '../../libraries/access-policy.js';
import { blockWhenInUse, inUse, notFound } from '../../libraries/errors.js';
import { contains, orderBy, pagination } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';
import { removeObject } from '../../libraries/storage.js';
import { lockLessonObjects } from '../files/lesson-objects.repository.js';
import { countCompletedLessons } from '../progress/progress.repository.js';
import { summarize } from '../progress/progress-summary.js';
import { getCourseStats } from './courses.repository.js';

async function toCourses(user, courses) {
  const ids = courses.map((course) => course.id);
  const [statsOf, completedOf, managedIds] = await Promise.all([
    getCourseStats(ids),
    user.role === 'student' ? countCompletedLessons(user.id, ids) : null,
    user.role === 'teacher' ? findManagedCourseIds(user, ids) : null,
  ]);
  return courses.map((course) => {
    const { thumbnailKey, ...rest } = course;
    const { studentCount, ...lessonStats } = statsOf(course.id);
    return {
      ...rest,
      hasThumbnail: Boolean(thumbnailKey),
      ...lessonStats,
      ...(user.role === 'student'
        ? { progress: summarize(lessonStats, completedOf(course.id)) }
        : { studentCount }),
      ...(managedIds && { canManageQuestions: managedIds.has(course.id) }),
    };
  });
}

const toCourse = async (user, course) => (await toCourses(user, [course]))[0];

export const searchFilter = (q) => (q ? { OR: [{ name: contains(q) }, { code: contains(q) }] } : {});

export async function listCourses(user, query) {
  const where = {
    AND: [courseScope(user), { status: query.status, category: query.category }, searchFilter(query.q)],
  };
  const [courses, total] = await Promise.all([
    prisma.course.findMany({ where, orderBy: orderBy(query.sort, 'name'), ...pagination(query) }),
    prisma.course.count({ where }),
  ]);
  return { items: await toCourses(user, courses), total };
}

export const getCourse = async (user, id) => toCourse(user, await getAccessibleCourse(user, id));

export const createCourse = async (user, data) => toCourse(user, await prisma.course.create({ data }));

export async function updateCourse(user, id, data) {
  await getAccessibleCourse(user, id);
  return toCourse(user, await prisma.course.update({ where: { id }, data }));
}

export async function deleteCourse(id) {
  const message = 'Khóa học đã có đăng ký hoặc dữ liệu học tập nên không xóa được. Hãy chuyển sang ngừng hoạt động.';
  const objectKeys = await blockWhenInUse(message, () =>
    prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw`SELECT thumbnail_key FROM courses WHERE id = ${id}::uuid FOR UPDATE`;
      if (!row) throw notFound('Không tìm thấy khóa học.');
      if (await tx.enrollment.count({ where: { courseId: id } })) throw inUse(message);
      const lessonKeys = await lockLessonObjects(tx, { courseId: id });
      await tx.courseTeacher.deleteMany({ where: { courseId: id } });
      await tx.lesson.deleteMany({ where: { courseId: id } });
      await tx.course.delete({ where: { id } });
      return [row.thumbnail_key, ...lessonKeys];
    }),
  );
  await Promise.all(objectKeys.map(removeObject));
}

export async function setThumbnail(user, id, objectKey) {
  const { previousKey, course } = await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw`SELECT thumbnail_key FROM courses WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
    if (!row) throw notFound('Không tìm thấy khóa học.');
    return {
      previousKey: row.thumbnail_key,
      course: await tx.course.update({ where: { id }, data: { thumbnailKey: objectKey } }),
    };
  });
  await removeObject(previousKey);
  return toCourse(user, course);
}
