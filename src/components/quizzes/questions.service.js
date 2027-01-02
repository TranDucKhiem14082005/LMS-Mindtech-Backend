import { getAccessibleLesson, getManagedLesson } from '../../libraries/access-policy.js';
import { forbidden, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { assertSameIds } from '../../libraries/same-ids.js';
import { removeObject } from '../../libraries/storage.js';
import { completeViewedStudents, lockLessonForChange } from '../lessons/completion.repository.js';
import { assertValidOptions, toOptionRows } from './question-types.js';

export const withOptions = { options: { orderBy: { position: 'asc' } } };

const toQuestion = (question) => ({
  id: question.id,
  lessonId: question.lessonId,
  type: question.type,
  prompt: question.prompt,
  explanation: question.explanation,
  hasImage: Boolean(question.imageKey),
  points: question.points,
  position: question.position,
  isActive: question.isActive,
  options: question.options.map(({ id, content, isCorrect, matchContent, position }) => ({
    id, content, isCorrect, matchContent, position,
  })),
});

export async function listQuestions(user, lessonId) {
  await getManagedLesson(user, lessonId);
  const questions = await prisma.question.findMany({
    where: { lessonId },
    include: withOptions,
    orderBy: { position: 'asc' },
  });
  return questions.map(toQuestion);
}

export async function createQuestion(user, lessonId, { options, ...data }) {
  await getManagedLesson(user, lessonId);
  assertValidOptions({ ...data, options });
  const question = await prisma.$transaction(async (tx) => {
    await lockLessonForChange(tx, lessonId);
    const { _max } = await tx.question.aggregate({ where: { lessonId }, _max: { position: true } });
    return tx.question.create({
      data: {
        ...data,
        lessonId,
        position: (_max.position ?? 0) + 1,
        options: { create: toOptionRows(data.type, options) },
      },
      include: withOptions,
    });
  });
  return toQuestion(question);
}

export async function reorderQuestions(user, lessonId, questionIds) {
  await getManagedLesson(user, lessonId);
  await prisma.$transaction(async (tx) => {
    await lockLessonForChange(tx, lessonId);
    const existing = await tx.question.findMany({ where: { lessonId }, select: { id: true } });
    assertSameIds(existing, questionIds, 'questionIds', 'Danh sách phải gồm đủ mọi câu hỏi của bài, không trùng.');
    await tx.$executeRaw`
      UPDATE questions q SET position = o.position, updated_at = ${new Date()}
      FROM unnest(${questionIds}::uuid[]) WITH ORDINALITY AS o(id, position)
      WHERE q.id = o.id AND q.position <> o.position`;
  });
  return listQuestions(user, lessonId);
}

async function findQuestion(id, db = prisma) {
  const question = await db.question.findUnique({ where: { id }, include: withOptions });
  if (!question) throw notFound('Không tìm thấy câu hỏi.');
  return question;
}

export async function assertCanManageQuestion(user, id) {
  await getManagedLesson(user, (await findQuestion(id)).lessonId);
}

// Đọc lại câu hỏi sau khi đã khóa bài, vì nó có thể vừa bị sửa hoặc xóa.
async function lockQuestion(tx, user, id) {
  const { lessonId } = await findQuestion(id, tx);
  await lockLessonForChange(tx, lessonId);
  await getManagedLesson(user, lessonId, tx);
  return findQuestion(id, tx);
}

// Ảnh đã nằm trong lượt làm bài phải được giữ lại để xem lịch sử.
async function findUnusedImage(tx, { id, imageKey }) {
  if (!imageKey) return null;
  const count = await tx.attemptAnswer.count({
    where: { questionId: id, questionSnapshot: { path: ['imageKey'], equals: imageKey } },
  });
  return count ? null : imageKey;
}

export async function updateQuestion(user, id, { options, ...data }) {
  const question = await prisma.$transaction(async (tx) => {
    const current = await lockQuestion(tx, user, id);
    const type = data.type ?? current.type;
    assertValidOptions({ type, prompt: data.prompt ?? current.prompt, options: options ?? current.options });
    if (options) await tx.questionOption.deleteMany({ where: { questionId: id } });
    const updated = await tx.question.update({
      where: { id },
      data: { ...data, ...(options && { options: { create: toOptionRows(type, options) } }) },
      include: withOptions,
    });
    await completeViewedStudents(tx, current.lessonId);
    return updated;
  });
  return toQuestion(question);
}

export async function deleteQuestion(user, id) {
  const unusedImage = await prisma.$transaction(async (tx) => {
    const question = await lockQuestion(tx, user, id);
    const imageKey = await findUnusedImage(tx, question);
    const { lessonId, position } = question;
    await tx.question.delete({ where: { id } });
    await tx.$executeRaw`
      UPDATE questions SET position = position - 1 WHERE lesson_id = ${lessonId}::uuid AND position > ${position}`;
    await completeViewedStudents(tx, lessonId);
    return imageKey;
  });
  await removeObject(unusedImage);
}

export async function setQuestionImage(user, id, imageKey) {
  const { question, unusedImage } = await prisma.$transaction(async (tx) => {
    const current = await lockQuestion(tx, user, id);
    return {
      unusedImage: await findUnusedImage(tx, current),
      question: await tx.question.update({ where: { id }, data: { imageKey }, include: withOptions }),
    };
  });
  await removeObject(unusedImage);
  return toQuestion(question);
}

export async function getQuestionImage(user, id) {
  const question = await findQuestion(id);
  if (user.role === 'student') {
    await getAccessibleLesson(user, question.lessonId);
    if (!question.isActive) throw forbidden('Câu hỏi này đang ngừng dùng.');
  } else {
    await getManagedLesson(user, question.lessonId);
  }
  return question.imageKey;
}
