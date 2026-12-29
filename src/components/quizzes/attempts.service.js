import { getAccessibleLesson, getVisibleStudent } from '../../libraries/access-policy.js';
import { AppError, forbidden, invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { lockLessonForRead, markCompleted } from '../lessons/completion.repository.js';
import { withOptions } from './questions.service.js';

const NEWEST_FIRST = [{ submittedAt: 'desc' }, { id: 'desc' }];

const activeQuestions = (db, lessonId) =>
  db.question.findMany({ where: { lessonId, isActive: true }, include: withOptions, orderBy: { position: 'asc' } });

const incomplete = (message) => new AppError(422, 'QUIZ_INCOMPLETE', message);

export const toAttempt = ({ id, score, maxScore, correctCount, totalCount, submittedAt }) => ({
  id,
  score,
  maxScore,
  correctCount,
  totalCount,
  submittedAt,
});

async function toAttemptDetail(attempt, db = prisma) {
  const progress = await db.lessonProgress.findUnique({
    where: { lessonId_userId: { lessonId: attempt.lessonId, userId: attempt.userId } },
  });
  return {
    ...toAttempt(attempt),
    lessonId: attempt.lessonId,
    lessonCompleted: Boolean(progress?.completedAt),
    answers: attempt.answers.map(({ questionSnapshot, selectedOptionId, isCorrect }) => ({
      prompt: questionSnapshot.prompt,
      options: questionSnapshot.options,
      selectedOptionId,
      correctOptionId: questionSnapshot.correctOptionId,
      isCorrect,
      points: questionSnapshot.points,
    })),
  };
}

export async function getQuiz(user, lessonId) {
  const lesson = await getAccessibleLesson(user, lessonId);
  const questions = await activeQuestions(prisma, lessonId);
  return {
    lessonId,
    lessonTitle: lesson.title,
    questions: questions.map(({ id, type, prompt, points, options }) => ({
      id,
      type,
      prompt,
      points,
      options: options.map((option) => ({ id: option.id, content: option.content })),
    })),
  };
}

function grade(questions, answers) {
  if (!questions.length) throw incomplete('Bài học này chưa có câu hỏi ôn tập.');
  const selected = new Map(answers.map(({ questionId, optionId }) => [questionId, optionId]));
  if (selected.size !== answers.length || answers.length !== questions.length) {
    throw incomplete('Hãy trả lời đủ tất cả câu hỏi, mỗi câu một đáp án.');
  }
  return questions.map((question, index) => {
    const option = question.options.find(({ id }) => id === selected.get(question.id));
    if (!option) throw incomplete('Câu hỏi đã thay đổi hoặc còn thiếu câu trả lời. Hãy tải lại trang và làm lại.');
    return {
      questionId: question.id,
      position: index + 1,
      selectedOptionId: option.id,
      isCorrect: option.isCorrect,
      questionSnapshot: {
        type: question.type,
        prompt: question.prompt,
        points: question.points,
        options: question.options.map(({ id, content }) => ({ id, content })),
        correctOptionId: question.options.find(({ isCorrect }) => isCorrect).id,
      },
    };
  });
}

const sumPoints = (answers) => answers.reduce((sum, { questionSnapshot }) => sum + questionSnapshot.points, 0);

export function submitAttempt(user, lessonId, answers) {
  return prisma.$transaction(async (tx) => {
    await lockLessonForRead(tx, lessonId);
    await getAccessibleLesson(user, lessonId, tx);
    const progress = await tx.lessonProgress.findUnique({
      where: { lessonId_userId: { lessonId, userId: user.id } },
    });
    if (!progress?.firstViewedAt) {
      throw new AppError(409, 'LESSON_NOT_VIEWED', 'Hãy xem bài học trước khi làm ôn tập.');
    }

    const graded = grade(await activeQuestions(tx, lessonId), answers);
    const correct = graded.filter((answer) => answer.isCorrect);
    const submittedAt = new Date();
    const attempt = await tx.quizAttempt.create({
      data: {
        lessonId,
        userId: user.id,
        score: sumPoints(correct),
        maxScore: sumPoints(graded),
        correctCount: correct.length,
        totalCount: graded.length,
        submittedAt,
        answers: { create: graded },
      },
      include: { answers: { orderBy: { position: 'asc' } } },
    });
    await markCompleted(tx, lessonId, user.id, submittedAt);
    return toAttemptDetail(attempt, tx);
  });
}

export async function listAttempts(user, lessonId, studentId) {
  const lesson = await getAccessibleLesson(user, lessonId);
  const userId = await resolveStudentId(user, lesson.courseId, studentId);
  const attempts = await prisma.quizAttempt.findMany({ where: { lessonId, userId }, orderBy: NEWEST_FIRST });
  return attempts.map(toAttempt);
}

export async function resolveStudentId(user, courseId, studentId) {
  if (user.role === 'student') {
    if (studentId && studentId !== user.id) throw forbidden();
    return user.id;
  }
  if (!studentId) throw invalidField('studentId', 'Cần chọn học sinh.');
  return (await getVisibleStudent(user, courseId, studentId)).id;
}

export async function getAttempt(user, id) {
  const attempt = await prisma.quizAttempt.findUnique({
    where: { id },
    include: { answers: { orderBy: { position: 'asc' } } },
  });
  if (!attempt) throw notFound('Không tìm thấy lượt làm bài.');
  if (user.role === 'student' && attempt.userId !== user.id) throw forbidden();
  const lesson = await getAccessibleLesson(user, attempt.lessonId);
  await resolveStudentId(user, lesson.courseId, attempt.userId);
  return toAttemptDetail(attempt);
}
