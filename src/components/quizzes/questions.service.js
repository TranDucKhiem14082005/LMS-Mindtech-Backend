import { getAccessibleLesson } from '../../libraries/access-policy.js';
import { invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { completeViewedStudents, lockLessonForChange } from '../lessons/completion.repository.js';
import { assertSameIds } from '../lessons/lessons.service.js';

export const withOptions = { options: { orderBy: { position: 'asc' } } };

const toQuestion = (question) => ({
  id: question.id,
  lessonId: question.lessonId,
  type: question.type,
  prompt: question.prompt,
  points: question.points,
  position: question.position,
  isActive: question.isActive,
  options: question.options.map(({ id, content, isCorrect, position }) => ({ id, content, isCorrect, position })),
});

function assertValidOptions(type, options) {
  const isCountValid = type === 'true_false' ? options.length === 2 : options.length >= 2 && options.length <= 6;
  if (!isCountValid) {
    throw invalidField(
      'options',
      type === 'true_false' ? 'Câu đúng/sai phải có đúng 2 lựa chọn.' : 'Câu trắc nghiệm phải có từ 2 đến 6 lựa chọn.',
    );
  }
  if (options.filter((option) => option.isCorrect).length !== 1) {
    throw invalidField('options', 'Phải chọn đúng một đáp án đúng.');
  }
}

const toOptionRows = (options) =>
  options.map(({ content, isCorrect }, index) => ({ content, isCorrect, position: index + 1 }));

export async function listQuestions(user, lessonId) {
  await getAccessibleLesson(user, lessonId);
  const questions = await prisma.question.findMany({
    where: { lessonId },
    include: withOptions,
    orderBy: { position: 'asc' },
  });
  return questions.map(toQuestion);
}

export async function createQuestion(user, lessonId, { options, ...data }) {
  await getAccessibleLesson(user, lessonId);
  assertValidOptions(data.type, options);
  const question = await prisma.$transaction(async (tx) => {
    await lockLessonForChange(tx, lessonId);
    const { _max } = await tx.question.aggregate({ where: { lessonId }, _max: { position: true } });
    return tx.question.create({
      data: { ...data, lessonId, position: (_max.position ?? 0) + 1, options: { create: toOptionRows(options) } },
      include: withOptions,
    });
  });
  return toQuestion(question);
}

export async function reorderQuestions(user, lessonId, questionIds) {
  await getAccessibleLesson(user, lessonId);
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

// Đọc lại câu hỏi sau khi đã khóa bài, vì nó có thể vừa bị sửa hoặc xóa.
async function lockQuestion(tx, id) {
  const found = await tx.question.findUnique({ where: { id }, select: { lessonId: true } });
  if (found) await lockLessonForChange(tx, found.lessonId);
  const question = found && (await tx.question.findUnique({ where: { id }, include: withOptions }));
  if (!question) throw notFound('Không tìm thấy câu hỏi.');
  return question;
}

export async function updateQuestion(id, { options, ...data }) {
  const question = await prisma.$transaction(async (tx) => {
    const current = await lockQuestion(tx, id);
    assertValidOptions(data.type ?? current.type, options ?? current.options);
    if (options) await tx.questionOption.deleteMany({ where: { questionId: id } });
    const updated = await tx.question.update({
      where: { id },
      data: { ...data, ...(options && { options: { create: toOptionRows(options) } }) },
      include: withOptions,
    });
    await completeViewedStudents(tx, current.lessonId);
    return updated;
  });
  return toQuestion(question);
}

export async function deleteQuestion(id) {
  await prisma.$transaction(async (tx) => {
    const { lessonId, position } = await lockQuestion(tx, id);
    await tx.question.delete({ where: { id } });
    await tx.$executeRaw`
      UPDATE questions SET position = position - 1 WHERE lesson_id = ${lessonId}::uuid AND position > ${position}`;
    await completeViewedStudents(tx, lessonId);
  });
}
