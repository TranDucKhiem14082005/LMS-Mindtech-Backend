// Giữ khóa trên dòng lessons để việc sửa câu hỏi, xem bài và nộp bài không chen vào nhau.
export const lockLessonForChange = (tx, lessonId) =>
  tx.$queryRaw`SELECT id FROM lessons WHERE id = ${lessonId}::uuid FOR NO KEY UPDATE`;

export const lockLessonForRead = (tx, lessonId) =>
  tx.$queryRaw`SELECT id FROM lessons WHERE id = ${lessonId}::uuid FOR SHARE`;

export const recordView = (tx, lessonId, userId, now = new Date()) => tx.$executeRaw`
  INSERT INTO lesson_progress AS p (lesson_id, user_id, first_viewed_at, completed_at)
  SELECT l.id, ${userId}::uuid, ${now}, CASE
    WHEN l.complete_on_view
      AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.lesson_id = l.id AND q.is_active)
    THEN ${now}::timestamptz END
  FROM lessons l WHERE l.id = ${lessonId}::uuid
  ON CONFLICT (lesson_id, user_id) DO UPDATE SET
    first_viewed_at = COALESCE(p.first_viewed_at, EXCLUDED.first_viewed_at),
    completed_at = COALESCE(p.completed_at, EXCLUDED.completed_at)`;

export const completeViewedStudents = (tx, lessonId, now = new Date()) => tx.$executeRaw`
  UPDATE lesson_progress p SET completed_at = ${now}
  FROM lessons l
  WHERE l.id = ${lessonId}::uuid AND l.complete_on_view AND p.lesson_id = l.id
    AND p.first_viewed_at IS NOT NULL AND p.completed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.lesson_id = l.id AND q.is_active)`;

export const markCompleted = (tx, lessonId, userId, now) =>
  tx.lessonProgress.updateMany({ where: { lessonId, userId, completedAt: null }, data: { completedAt: now } });
