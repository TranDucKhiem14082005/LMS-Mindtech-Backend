// Tên được chép lại lúc thao tác, để nhật ký vẫn đọc được khi đối tượng đổi tên hoặc bị xóa.
export const recordAudit = (tx, { action, actorId, courseId, lessonId = null, targetUserId = null }) => tx.$executeRaw`
  INSERT INTO audit_logs (action, actor_id, course_id, lesson_id, target_user_id,
    actor_name, course_name, lesson_title, target_name, created_at)
  SELECT ${action}::audit_action, a.id, c.id, l.id, t.id, a.full_name, c.name, l.title, t.full_name, ${new Date()}
  FROM courses c
  LEFT JOIN users a ON a.id = ${actorId}::uuid
  LEFT JOIN lessons l ON l.id = ${lessonId}::uuid
  LEFT JOIN users t ON t.id = ${targetUserId}::uuid
  WHERE c.id = ${courseId}::uuid`;
