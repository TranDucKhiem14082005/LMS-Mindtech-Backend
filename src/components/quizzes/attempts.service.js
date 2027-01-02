import { getAccessibleLesson, getVisibleStudent } from '../../libraries/access-policy.js';
import { AppError, forbidden, invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { shuffle } from '../../libraries/shuffle.js';
import { lockLessonForRead, markCompleted } from '../lessons/completion.repository.js';
import { isRandomQuiz, issueDraft, takeDraft } from './drafts.repository.js';
import { gradeAnswer, toAttemptAnswer, toSnapshot } from './question-types.js';
import { withOptions } from './questions.service.js';

const NEWEST_FIRST = [{ submittedAt: 'desc' }, { id: 'desc' }];

const activeQuestions = (db, lessonId) =>
  db.question.findMany({ where: { lessonId, isActive: true }, include: withOptions, orderBy: { position: 'asc' } });

const incomplete = (message) => new AppError(422, 'QUIZ_INCOMPLETE', message);

export const toAttempt = ({ id, score, maxScore, correctCount, totalCount, pendingCount, submittedAt }) => ({
  id,
  score,
  maxScore,
  correctCount,
  totalCount,
  pendingCount,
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
    answers: attempt.answers.map(toAttemptAnswer),
  };
}

const toOption = ({ id, content }) => ({ id, content });

// Thứ tự đưa ra luôn khác thứ tự đúng, vì học sinh phải xếp lại thì mới tính là đã trả lời.
function disorder(options) {
  const shuffled = shuffle(options);
  return shuffled.every((option, index) => option === options[index]) ? [...options.slice(1), options[0]] : shuffled;
}

const QUIZ_OPTIONS = {
  short_answer: () => [],
  fill_blank: (options) => options.map(({ id }) => ({ id, content: '' })),
  ordering: (options) => disorder(options).map(toOption),
};

// Chỉ trả những gì học sinh được biết trước khi nộp: không có đáp án của câu điền chữ, không lộ cặp ghép nối và thứ tự đúng.
const toQuizQuestion = ({ id, type, prompt, points, imageKey, options }) => ({
  id,
  type,
  prompt,
  points,
  hasImage: Boolean(imageKey),
  options: QUIZ_OPTIONS[type]?.(options) ?? options.map(toOption),
  matches:
    type === 'matching' ? shuffle(options.map(({ matchId, matchContent }) => ({ id: matchId, content: matchContent }))) : [],
});

const issueQuestions = (user, lessonId) =>
  prisma.$transaction(async (tx) => {
    await lockLessonForRead(tx, lessonId);
    const lesson = await getAccessibleLesson(user, lessonId, tx);
    const questions = await activeQuestions(tx, lessonId);
    return isRandomQuiz(lesson, questions) ? issueDraft(tx, lesson, user.id, questions) : questions;
  });

export async function getQuiz(user, lessonId) {
  const lesson = await getAccessibleLesson(user, lessonId);
  const questions = lesson.quizQuestionCount
    ? await issueQuestions(user, lessonId)
    : await activeQuestions(prisma, lessonId);
  return {
    lessonId,
    lessonTitle: lesson.title,
    questions: questions.map(toQuizQuestion),
  };
}

function grade(questions, answers) {
  if (!questions.length) throw incomplete('Bài học này chưa có câu hỏi ôn tập.');
  const answerOf = new Map(answers.map((answer) => [String(answer?.questionId).toLowerCase(), answer]));
  if (answerOf.size !== answers.length || answers.length !== questions.length) {
    throw incomplete('Hãy trả lời đủ tất cả câu hỏi, mỗi câu một lần.');
  }
  return questions.map((question, index) => {
    const result = gradeAnswer(question, answerOf.get(question.id));
    if (!result) throw incomplete('Câu hỏi đã thay đổi hoặc còn thiếu câu trả lời. Hãy tải lại trang và làm lại.');
    return { questionId: question.id, position: index + 1, ...result, questionSnapshot: toSnapshot(question) };
  });
}

const sumPoints = (answers) => answers.reduce((sum, { questionSnapshot }) => sum + questionSnapshot.points, 0);

export function submitAttempt(user, lessonId, answers) {
  return prisma.$transaction(async (tx) => {
    await lockLessonForRead(tx, lessonId);
    const lesson = await getAccessibleLesson(user, lessonId, tx);
    const progress = await tx.lessonProgress.findUnique({
      where: { lessonId_userId: { lessonId, userId: user.id } },
    });
    if (!progress?.firstViewedAt) {
      throw new AppError(409, 'LESSON_NOT_VIEWED', 'Hãy xem bài học trước khi làm ôn tập.');
    }

    const active = await activeQuestions(tx, lessonId);
    const draft = await takeDraft(tx, lessonId, user.id, active);
    const questions = isRandomQuiz(lesson, active) ? draft : active;
    if (!questions) throw incomplete('Đề ôn tập đã thay đổi. Hãy tải lại trang và làm lại.');
    const graded = grade(questions, answers);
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
        pendingCount: graded.filter((answer) => answer.isCorrect === null).length,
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

export async function findAttempt(user, id, db = prisma) {
  const attempt = await db.quizAttempt.findUnique({
    where: { id },
    include: { answers: { orderBy: { position: 'asc' } } },
  });
  if (!attempt) throw notFound('Không tìm thấy lượt làm bài.');
  if (user.role === 'student' && attempt.userId !== user.id) throw forbidden();
  const lesson = await getAccessibleLesson(user, attempt.lessonId);
  await resolveStudentId(user, lesson.courseId, attempt.userId);
  return attempt;
}

export const getAttempt = async (user, id) => toAttemptDetail(await findAttempt(user, id));

export async function getAttemptImage(user, id, position) {
  const { answers } = await findAttempt(user, id);
  return answers.find((answer) => String(answer.position) === position)?.questionSnapshot.imageKey;
}
