import { shuffle } from '../../libraries/shuffle.js';

export const isRandomQuiz = ({ quizQuestionCount }, questions) =>
  quizQuestionCount !== null && quizQuestionCount < questions.length;

const pick = (questions, ids) => questions.filter(({ id }) => ids.includes(id));

export async function issueDraft(tx, { id: lessonId, quizQuestionCount }, userId, questions) {
  // Mở hai tab cùng lúc phải nhận cùng một đề.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`quiz_draft:${lessonId}:${userId}`}, 0))`;
  const where = { lessonId_userId: { lessonId, userId } };
  const draft = await tx.quizDraft.findUnique({ where });
  if (draft) {
    const issued = pick(questions, draft.questionIds);
    if (issued.length === draft.questionIds.length) return issued;
  }
  const questionIds = shuffle(questions.map(({ id }) => id)).slice(0, quizQuestionCount);
  await tx.quizDraft.upsert({
    where,
    create: { lessonId, userId, questionIds },
    update: { questionIds, createdAt: new Date() },
  });
  return pick(questions, questionIds);
}

// Xóa và đọc trong một lệnh để hai lần nộp đồng thời không dùng chung một đề.
export async function takeDraft(tx, lessonId, userId, questions) {
  const [draft] = await tx.$queryRaw`
    DELETE FROM quiz_drafts WHERE lesson_id = ${lessonId}::uuid AND user_id = ${userId}::uuid
    RETURNING question_ids AS "questionIds"`;
  if (!draft) return null;
  const issued = pick(questions, draft.questionIds);
  return issued.length === draft.questionIds.length ? issued : null;
}
