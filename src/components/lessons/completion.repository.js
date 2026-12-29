import { notifyLessonCompleted } from '../notifications/notifications.repository.js';

// Giữ khóa trên dòng lessons để việc sửa câu hỏi, xem bài và nộp bài không chen vào nhau.
export const lockLessonForChange = (tx, lessonId) =>
  tx.$queryRaw`SELECT id FROM lessons WHERE id = ${lessonId}::uuid FOR NO KEY UPDATE`;

export const lockLessonForRead = (tx, lessonId) =>
  tx.$queryRaw`SELECT id FROM lessons WHERE id = ${lessonId}::uuid FOR SHARE`;

export async function recordView(tx, lessonId, userId, now = new Date()) {
  const rows = await tx.$queryRaw`
  INSERT INTO lesson_progress AS p (lesson_id, user_id, first_viewed_at, completed_at)
  SELECT l.id, ${userId}::uuid, ${now}, CASE
    WHEN l.complete_on_view
      AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.lesson_id = l.id AND q.is_active)
    THEN ${now}::timestamptz END
  FROM lessons l WHERE l.id = ${lessonId}::uuid
  ON CONFLICT (lesson_id, user_id) DO UPDATE SET
    first_viewed_at = COALESCE(p.first_viewed_at, EXCLUDED.first_viewed_at),
    completed_at = COALESCE(p.completed_at, EXCLUDED.completed_at)
  RETURNING (xmax = 0 AND completed_at IS NOT NULL) AS completed`;
  if (rows[0]?.completed) await notifyLessonCompleted(tx, lessonId, [userId]);
}

export async function completeViewedStudents(tx, lessonId, now = new Date()) {
  const rows = await tx.$queryRaw`
  UPDATE lesson_progress p SET completed_at = ${now}
  FROM lessons l
  WHERE l.id = ${lessonId}::uuid AND l.complete_on_view AND p.lesson_id = l.id
    AND p.first_viewed_at IS NOT NULL AND p.completed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.lesson_id = l.id AND q.is_active)
  RETURNING p.user_id`;
  await notifyLessonCompleted(tx, lessonId, rows.map((row) => row.user_id));
}

export async function markCompleted(tx, lessonId, userId, now) {
  const { count } = await tx.lessonProgress.updateMany({
    where: { lessonId, userId, completedAt: null },
    data: { completedAt: now },
  });
  if (count) await notifyLessonCompleted(tx, lessonId, [userId]);
}
