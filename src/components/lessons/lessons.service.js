import { getAccessibleCourse, getAccessibleLesson } from '../../libraries/access-policy.js';
import { forbidden, invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { toAsset } from '../files/assets.service.js';
import { completeViewedStudents, lockLessonForRead, recordView } from './completion.repository.js';

const itemInclude = (user) => ({
  openedBy: { select: { id: true, fullName: true } },
  questions: { where: { isActive: true }, select: { id: true }, take: 1 },
  progress: { where: { userId: user.id } },
});

export const lessonStatus = (lesson, progress) => {
  if (progress?.completedAt) return 'completed';
  return lesson.openedAt ? 'open' : 'locked';
};

function toLessonItem(user, lesson) {
  const [progress] = lesson.progress;
  return {
    id: lesson.id,
    courseId: lesson.courseId,
    title: lesson.title,
    position: lesson.position,
    isOpen: Boolean(lesson.openedAt),
    openedAt: lesson.openedAt,
    hasQuiz: lesson.questions.length > 0,
    ...(user.role === 'student'
      ? { status: lessonStatus(lesson, progress), completedAt: progress?.completedAt ?? null }
      : { isActive: lesson.isActive, completeOnView: lesson.completeOnView, openedBy: lesson.openedBy }),
  };
}

async function loadLesson(user, id) {
  const lesson = await prisma.lesson.findUnique({
    where: { id },
    include: {
      ...itemInclude(user),
      course: { select: { name: true } },
      assets: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  });
  return {
    ...toLessonItem(user, lesson),
    content: lesson.content,
    practiceGuide: lesson.practiceGuide,
    assets: lesson.assets.map(toAsset),
    courseName: lesson.course.name,
  };
}

export async function listLessons(user, courseId) {
  await getAccessibleCourse(user, courseId);
  const lessons = await prisma.lesson.findMany({
    where: { courseId, isActive: user.role === 'admin' ? undefined : true },
    include: itemInclude(user),
    orderBy: { position: 'asc' },
  });
  return lessons.map((lesson) => toLessonItem(user, lesson));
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

export function assertSameIds(existing, ids, field, message) {
  const wanted = new Set(ids);
  const isSame =
    wanted.size === ids.length && existing.length === ids.length && existing.every(({ id }) => wanted.has(id));
  if (!isSame) throw invalidField(field, message);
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

export async function openLesson(user, id) {
  await getAccessibleLesson(user, id);
  const now = new Date();
  const opened = await prisma.$executeRaw`
    UPDATE lessons SET opened_at = ${now}, opened_by = ${user.id}::uuid, updated_at = ${now}
    WHERE id = ${id}::uuid AND opened_at IS NULL AND is_active AND EXISTS (
      SELECT 1 FROM course_teachers t
      WHERE t.course_id = lessons.course_id AND t.teacher_id = ${user.id}::uuid AND t.revoked_at IS NULL)`;
  const lesson = await prisma.lesson.findUnique({ where: { id }, include: itemInclude(user) });
  if (!opened && !lesson.openedAt) throw forbidden();
  return toLessonItem(user, lesson);
}
