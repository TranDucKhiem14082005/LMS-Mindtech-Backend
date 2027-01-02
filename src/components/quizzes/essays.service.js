import { classScope } from '../../libraries/access-policy.js';
import { conflict, invalidField, notFound } from '../../libraries/errors.js';
import { contains, pagination } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';
import { notifyEssayGraded } from '../notifications/notifications.repository.js';
import { findAttempt } from './attempts.service.js';

const ORDERS = {
  pending: [{ attempt: { submittedAt: 'asc' } }, { id: 'asc' }],
  graded: [{ gradedAt: 'desc' }, { id: 'asc' }],
};

const person = { select: { id: true, fullName: true } };
const include = {
  gradedBy: person,
  attempt: {
    include: {
      lesson: { select: { id: true, title: true, course: { select: { id: true, name: true } } } },
      user: {
        select: {
          ...person.select,
          enrollments: { select: { courseId: true, class: { select: { id: true, name: true } } } },
        },
      },
    },
  },
};

function toEssay({ position, questionSnapshot: snapshot, response, earnedPoints, feedback, gradedAt, gradedBy, attempt }) {
  const { lesson, user } = attempt;
  return {
    attemptId: attempt.id,
    position,
    prompt: snapshot.prompt,
    explanation: snapshot.explanation,
    hasImage: Boolean(snapshot.imageKey),
    points: snapshot.points,
    text: response.text,
    earnedPoints,
    feedback,
    submittedAt: attempt.submittedAt,
    gradedAt,
    gradedBy,
    student: { id: user.id, fullName: user.fullName },
    class: user.enrollments.find(({ courseId }) => courseId === lesson.course.id)?.class ?? null,
    course: lesson.course,
    lesson: { id: lesson.id, title: lesson.title },
  };
}

const granted = { status: 'granted' };

// Giáo viên chỉ chấm học sinh đang học lớp mình dạy; Admin chấm mọi học sinh. Lọc lớp và khóa phải xét trên cùng một đăng ký.
async function essayScope(user, { courseId, classId }) {
  if (user.role === 'admin' && !classId) return courseId ? { lesson: { courseId } } : {};
  const classes = await prisma.courseClass.findMany({
    where: { AND: [classScope(user), { ...(courseId && { courseId }), ...(classId && { id: classId }) }] },
    select: { id: true, courseId: true },
  });
  return {
    OR: classes.map((item) => ({
      lesson: { courseId: item.courseId, ...(user.role !== 'admin' && { isActive: true }) },
      user: { role: 'student', enrollments: { some: { classId: item.id, ...(user.role !== 'admin' && granted) } } },
    })),
  };
}

const statusFilter = { pending: { isCorrect: null }, graded: { gradedAt: { not: null } } };

const essayWhere = async (user, { status, q, ...filters }) => ({
  ...statusFilter[status],
  attempt: {
    AND: [
      await essayScope(user, filters),
      q ? { OR: [{ user: { fullName: contains(q) } }, { lesson: { title: contains(q) } }] } : {},
    ],
  },
});

export const countPendingEssays = async (user) =>
  prisma.attemptAnswer.count({ where: await essayWhere(user, { status: 'pending' }) });

export async function listEssays(user, query) {
  const where = await essayWhere(user, query);
  const [items, total] = await Promise.all([
    prisma.attemptAnswer.findMany({ where, include, orderBy: ORDERS[query.status], ...pagination(query) }),
    prisma.attemptAnswer.count({ where }),
  ]);
  return { items: items.map(toEssay), total };
}

export async function gradeEssay(user, attemptId, position, { points, feedback }) {
  const essay = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM quiz_attempts WHERE id = ${attemptId}::uuid FOR UPDATE`;
    const attempt = await findAttempt(user, attemptId, tx);
    const answer = attempt.answers.find((item) => String(item.position) === position);
    if (!answer) throw notFound('Không tìm thấy câu trả lời.');
    const { type, points: maxPoints } = answer.questionSnapshot;
    if (type !== 'essay') throw conflict('Câu này được chấm tự động.');
    if (points > maxPoints) throw invalidField('points', `Điểm tối đa của câu này là ${maxPoints}.`);

    const graded = await tx.attemptAnswer.update({
      where: { id: answer.id },
      data: {
        earnedPoints: points,
        isCorrect: points === maxPoints,
        ...(feedback !== undefined && { feedback: feedback.trim() }),
        gradedAt: new Date(),
        gradedById: user.id,
      },
      include,
    });
    const isPending = answer.isCorrect === null;
    const pendingCount = attempt.pendingCount - (isPending ? 1 : 0);
    await tx.quizAttempt.update({
      where: { id: attemptId },
      data: {
        score: attempt.score - (answer.earnedPoints ?? 0) + points,
        correctCount: attempt.correctCount - (answer.isCorrect ? 1 : 0) + (graded.isCorrect ? 1 : 0),
        pendingCount,
      },
    });
    if (isPending && !pendingCount) await notifyEssayGraded(tx, attempt);
    return graded;
  });
  return toEssay(essay);
}
