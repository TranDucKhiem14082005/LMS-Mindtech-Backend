import { courseScope, findManagedCourseIds, getAccessibleCourse } from '../../libraries/access-policy.js';
import { blockWhenInUse, inUse, invalidField, notFound } from '../../libraries/errors.js';
import { contains, pagination } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';
import { removeObject } from '../../libraries/storage.js';
import { lockLessonObjects } from '../files/lesson-objects.repository.js';
import { countCompletedLessons } from '../progress/progress.repository.js';
import { summarize } from '../progress/progress-summary.js';
import { courseOrderBy } from './course-order.js';
import { countOpenedLessons, findStudentClasses, getCourseStats } from './courses.repository.js';

const include = { program: { select: { id: true, name: true } }, previous: { select: { id: true, code: true, name: true } } };

async function describeForStudent(user, ids) {
  const [statsOf, completedOf, openedOf, classOf] = await Promise.all([
    getCourseStats(ids),
    countCompletedLessons(user.id, ids),
    countOpenedLessons(user.id, ids),
    findStudentClasses(user.id, ids),
  ]);
  return (id) => {
    const counts = { lessonCount: statsOf(id).lessonCount, openedLessonCount: openedOf(id) };
    return { ...counts, progress: summarize(counts, completedOf(id)), class: classOf(id) };
  };
}

async function describeForTeacher(user, ids) {
  const [statsOf, managedIds] = await Promise.all([getCourseStats(ids, user.id), findManagedCourseIds(user, ids)]);
  return (id) => ({ ...statsOf(id), canManageQuestions: managedIds.has(id) });
}

const describe = (user, ids) => {
  if (user.role === 'student') return describeForStudent(user, ids);
  return user.role === 'teacher' ? describeForTeacher(user, ids) : getCourseStats(ids);
};

async function toCourses(user, courses) {
  const detailsOf = await describe(
    user,
    courses.map((course) => course.id),
  );
  return courses.map(({ thumbnailKey, ...course }) => ({
    ...course,
    category: course.program?.name ?? null,
    hasThumbnail: Boolean(thumbnailKey),
    ...detailsOf(course.id),
  }));
}

const toCourse = async (user, course) => (await toCourses(user, [course]))[0];

export const searchFilter = (q) => (q ? { OR: [{ name: contains(q) }, { code: contains(q) }] } : {});

const gradeFilter = (grade) =>
  grade
    ? {
        OR: [
          { gradeFrom: { lte: grade }, gradeTo: null },
          { gradeFrom: null, gradeTo: { gte: grade } },
          { gradeFrom: { lte: grade }, gradeTo: { gte: grade } },
        ],
      }
    : {};

export async function listCourses(user, query) {
  const where = {
    AND: [courseScope(user), { status: query.status, programId: query.programId }, gradeFilter(query.grade), searchFilter(query.q)],
  };
  const [courses, total] = await Promise.all([
    prisma.course.findMany({ where, include, orderBy: courseOrderBy(query.sort), ...pagination(query) }),
    prisma.course.count({ where }),
  ]);
  // Khung chương trình dài, chỉ trả ở trang chi tiết.
  const items = await toCourses(user, courses.map((course) => ({ ...course, curriculum: undefined })));
  return { items, total };
}

export async function getCourse(user, id) {
  await getAccessibleCourse(user, id);
  return toCourse(user, await prisma.course.findUniqueOrThrow({ where: { id }, include }));
}

const nextPosition = async (programId) => {
  const { _max } = await prisma.course.aggregate({ where: { programId: programId ?? null }, _max: { position: true } });
  return (_max.position ?? 0) + 1;
};

async function assertCurriculum({ id = null, gradeFrom, gradeTo, programId, previousId }) {
  if (gradeFrom && gradeTo && gradeTo < gradeFrom) {
    throw invalidField('gradeTo', 'Lớp kết thúc phải bằng hoặc lớn hơn lớp bắt đầu.');
  }
  if (programId && !(await prisma.program.count({ where: { id: programId } }))) {
    throw invalidField('programId', 'Chương trình không tồn tại.');
  }
  if (!previousId) return;
  const chain = await prisma.$queryRaw`
    WITH RECURSIVE chain AS (
      SELECT id, previous_course_id FROM courses WHERE id = ${previousId}::uuid
      UNION SELECT c.id, c.previous_course_id FROM courses c JOIN chain ON c.id = chain.previous_course_id
    ) SELECT id FROM chain`;
  if (!chain.length) throw invalidField('previousId', 'Khóa học trước không tồn tại.');
  if (chain.some((course) => course.id === id)) {
    throw invalidField('previousId', 'Khóa học trước đang nối vòng về chính khóa này.');
  }
}

export async function createCourse(user, data) {
  await assertCurriculum(data);
  const position = await nextPosition(data.programId);
  return toCourse(user, await prisma.course.create({ data: { ...data, position }, include }));
}

export async function updateCourse(user, id, data) {
  const current = await getAccessibleCourse(user, id);
  await assertCurriculum({ ...current, ...data });
  const isMoved = data.programId !== undefined && data.programId !== current.programId;
  const position = isMoved ? await nextPosition(data.programId) : undefined;
  return toCourse(user, await prisma.course.update({ where: { id }, data: { ...data, position }, include }));
}

export async function deleteCourse(id) {
  const message = 'Khóa học đã có đăng ký hoặc dữ liệu học tập nên không xóa được. Hãy chuyển sang ngừng hoạt động.';
  const objectKeys = await blockWhenInUse(message, () =>
    prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw`SELECT thumbnail_key FROM courses WHERE id = ${id}::uuid FOR UPDATE`;
      if (!row) throw notFound('Không tìm thấy khóa học.');
      if (await tx.enrollment.count({ where: { courseId: id } })) throw inUse(message);
      const lessonKeys = await lockLessonObjects(tx, { courseId: id });
      await tx.courseClass.deleteMany({ where: { courseId: id } });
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
      course: await tx.course.update({ where: { id }, data: { thumbnailKey: objectKey }, include }),
    };
  });
  await removeObject(previousKey);
  return toCourse(user, course);
}
