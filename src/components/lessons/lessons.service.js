import {
  canManageQuestions, classScope, getAccessibleCourse, getAccessibleLesson, getVisibleClassIds,
} from '../../libraries/access-policy.js';
import { blockWhenInUse, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { assertSameIds } from '../../libraries/same-ids.js';
import { removeObject } from '../../libraries/storage.js';
import { byStatus } from '../classes/class-order.js';
import { toAsset } from '../files/assets.service.js';
import { lockLessonObjects } from '../files/lesson-objects.repository.js';
import { completeViewedStudents, lockLessonForRead, recordView } from './completion.repository.js';

const openedBy = { select: { id: true, fullName: true } };

const itemInclude = (user, classId) => ({
  classLessons: { where: { classId, class: classScope(user) }, include: { openedBy, class: { select: { status: true } } } },
  questions: { where: { isActive: true }, select: { id: true }, take: 1 },
  progress: { where: { userId: user.id } },
});

export const lessonStatus = (isOpen, progress) => {
  if (progress?.completedAt) return 'completed';
  return isOpen ? 'open' : 'locked';
};

function toLessonItem(user, lesson, classId) {
  const [progress] = lesson.progress;
  const { classLessons } = lesson;
  const isOpen = classLessons.length > 0;
  const opening = isOpen && (classId || user.role === 'student') ? classLessons[0] : null;
  return {
    id: lesson.id,
    courseId: lesson.courseId,
    title: lesson.title,
    position: lesson.position,
    isOpen,
    openedAt: opening?.openedAt ?? null,
    hasQuiz: lesson.questions.length > 0,
    ...(user.role === 'student'
      ? { status: lessonStatus(isOpen, progress), completedAt: progress?.completedAt ?? null }
      : {
          isActive: lesson.isActive,
          completeOnView: lesson.completeOnView,
          quizQuestionCount: lesson.quizQuestionCount,
          openedBy: opening?.openedBy ?? null,
          openClassCount: classLessons.length,
          openActiveClassCount: classLessons.filter((item) => item.class.status === 'active').length,
        }),
  };
}

export async function getLessonItem(user, id, classId) {
  const lesson = await prisma.lesson.findUnique({ where: { id }, include: itemInclude(user, classId) });
  if (!lesson) throw notFound('Không tìm thấy bài học.');
  return toLessonItem(user, lesson, classId);
}

async function listLessonClasses(user, { courseId, classLessons }) {
  const classes = await prisma.courseClass.findMany({
    where: { AND: [{ courseId }, classScope(user)] },
    select: { id: true, name: true, status: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const openings = new Map(classLessons.map((item) => [item.classId, item]));
  return classes.toSorted(byStatus).map((item) => {
    const opening = openings.get(item.id);
    return { ...item, isOpen: Boolean(opening), openedAt: opening?.openedAt ?? null, openedBy: opening?.openedBy ?? null };
  });
}

async function loadLesson(user, id) {
  const lesson = await prisma.lesson.findUnique({
    where: { id },
    include: {
      ...itemInclude(user),
      course: { select: { name: true } },
      assets: { orderBy: [{ position: 'asc' }, { id: 'asc' }] },
    },
  });
  return {
    ...toLessonItem(user, lesson),
    content: lesson.content,
    practiceGuide: lesson.practiceGuide,
    assets: lesson.assets.map(toAsset),
    courseName: lesson.course.name,
    ...(user.role !== 'student' && {
      canManageQuestions: await canManageQuestions(user, lesson.courseId),
      classes: await listLessonClasses(user, lesson),
    }),
  };
}

export async function listLessons(user, courseId, classId) {
  await getAccessibleCourse(user, courseId);
  if (classId) await getVisibleClassIds(user, courseId, classId);
  const lessons = await prisma.lesson.findMany({
    where: { courseId, isActive: user.role === 'admin' ? undefined : true },
    include: itemInclude(user, classId),
    orderBy: { position: 'asc' },
  });
  return lessons.map((lesson) => toLessonItem(user, lesson, classId));
}

const lockCourse = async (tx, courseId) => {
  const rows = await tx.$queryRaw`SELECT id FROM courses WHERE id = ${courseId}::uuid FOR NO KEY UPDATE`;
  if (!rows.length) throw notFound('Không tìm thấy khóa học.');
};

export async function createLesson(user, courseId, data) {
  const { id } = await prisma.$transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const { _max } = await tx.lesson.aggregate({ where: { courseId }, _max: { position: true } });
    return tx.lesson.create({ data: { ...data, courseId, position: (_max.position ?? 0) + 1 } });
  });
  return loadLesson(user, id);
}

export async function reorderLessons(user, courseId, lessonIds) {
  await prisma.$transaction(async (tx) => {
    await lockCourse(tx, courseId);
    const existing = await tx.lesson.findMany({ where: { courseId }, select: { id: true } });
    assertSameIds(existing, lessonIds, 'lessonIds', 'Danh sách phải gồm đủ mọi bài học của khóa, không trùng.');
    await tx.$executeRaw`
      UPDATE lessons l SET position = o.position, updated_at = ${new Date()}
      FROM unnest(${lessonIds}::uuid[]) WITH ORDINALITY AS o(id, position)
      WHERE l.id = o.id AND l.position <> o.position`;
  });
  return listLessons(user, courseId);
}

export async function viewLesson(user, id) {
  await getAccessibleLesson(user, id);
  if (user.role === 'student') await trackView(user, id);
  return loadLesson(user, id);
}

async function trackView(user, lessonId) {
  const progress = await prisma.lessonProgress.findUnique({
    where: { lessonId_userId: { lessonId, userId: user.id } },
  });
  if (progress?.firstViewedAt) return;
  await prisma.$transaction(async (tx) => {
    await lockLessonForRead(tx, lessonId);
    await getAccessibleLesson(user, lessonId, tx);
    await recordView(tx, lessonId, user.id);
  });
}

export async function updateLesson(user, id, data) {
  await getAccessibleLesson(user, id);
  await prisma.$transaction(async (tx) => {
    await tx.lesson.update({ where: { id }, data });
    await completeViewedStudents(tx, id);
  });
  return loadLesson(user, id);
}

export async function deleteLesson(id) {
  const objectKeys = await blockWhenInUse(
    'Bài học đã có học sinh xem hoặc làm ôn tập nên không xóa được. Hãy ẩn bài học.',
    () =>
      prisma.$transaction(async (tx) => {
        const found = await tx.lesson.findUnique({ where: { id }, select: { courseId: true } });
        if (found) await lockCourse(tx, found.courseId);
        const lesson = found && (await tx.lesson.findUnique({ where: { id } }));
        if (!lesson) throw notFound('Không tìm thấy bài học.');
        const keys = await lockLessonObjects(tx, { id });
        await tx.lesson.delete({ where: { id } });
        await tx.$executeRaw`
          UPDATE lessons SET position = position - 1
          WHERE course_id = ${lesson.courseId}::uuid AND position > ${lesson.position}`;
        return keys;
      }),
  );
  await Promise.all(objectKeys.map(removeObject));
}
