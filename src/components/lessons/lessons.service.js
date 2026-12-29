import { canManageQuestions, getAccessibleCourse, getAccessibleLesson } from '../../libraries/access-policy.js';
import { blockWhenInUse, forbidden, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { assertSameIds } from '../../libraries/same-ids.js';
import { removeObject } from '../../libraries/storage.js';
import { recordAudit } from '../audit-logs/audit-logs.repository.js';
import { toAsset } from '../files/assets.service.js';
import { lockLessonObjects } from '../files/lesson-objects.repository.js';
import { notifyLessonOpened } from '../notifications/notifications.repository.js';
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
      : {
          isActive: lesson.isActive,
          completeOnView: lesson.completeOnView,
          quizQuestionCount: lesson.quizQuestionCount,
          openedBy: lesson.openedBy,
        }),
  };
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
    ...(user.role !== 'student' && { canManageQuestions: await canManageQuestions(user, lesson.courseId) }),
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

export async function openLesson(user, id) {
  const { courseId } = await getAccessibleLesson(user, id);
  const now = new Date();
  const opened = await prisma.$transaction(async (tx) => {
    const count = await tx.$executeRaw`
    UPDATE lessons SET opened_at = ${now}, opened_by = ${user.id}::uuid, updated_at = ${now}
    WHERE id = ${id}::uuid AND opened_at IS NULL AND is_active AND EXISTS (
      SELECT 1 FROM course_teachers t
      WHERE t.course_id = lessons.course_id AND t.teacher_id = ${user.id}::uuid AND t.revoked_at IS NULL)`;
    if (count) {
      await notifyLessonOpened(tx, { id, courseId });
      await recordAudit(tx, { action: 'lesson_opened', actorId: user.id, courseId, lessonId: id });
    }
    return count;
  });
  const lesson = await prisma.lesson.findUnique({ where: { id }, include: itemInclude(user) });
  if (!opened && !lesson.openedAt) throw forbidden();
  return toLessonItem(user, lesson);
}

// UPDATE chờ các lượt nộp bài đang giữ khóa dòng lessons; lượt nộp đến sau sẽ thấy bài đã khóa.
export async function closeLesson(user, id) {
  const { courseId } = await getAccessibleLesson(user, id);
  await prisma.$transaction(async (tx) => {
    const count = await tx.$executeRaw`
      UPDATE lessons SET opened_at = NULL, opened_by = NULL, updated_at = ${new Date()}
      WHERE id = ${id}::uuid AND opened_at IS NOT NULL`;
    if (count) await recordAudit(tx, { action: 'lesson_closed', actorId: user.id, courseId, lessonId: id });
  });
  const lesson = await prisma.lesson.findUnique({ where: { id }, include: itemInclude(user) });
  if (!lesson) throw notFound('Không tìm thấy bài học.');
  return toLessonItem(user, lesson);
}
