import { getAccessibleLesson, getVisibleClassIds } from '../../libraries/access-policy.js';
import { contains, pagination } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';

const NEWEST_FIRST = [{ createdAt: 'desc' }, { id: 'desc' }];
const LESSON_HISTORY_LIMIT = 100;

const toAuditLog = (log) => ({
  id: log.id,
  action: log.action,
  actor: log.actorName === null ? null : { id: log.actorId, fullName: log.actorName },
  course: log.courseName === null ? null : { id: log.courseId, name: log.courseName },
  lesson: log.lessonTitle === null ? null : { id: log.lessonId, title: log.lessonTitle },
  class: log.className === null ? null : { id: log.classId, name: log.className },
  target: log.targetName === null ? null : { id: log.targetUserId, fullName: log.targetName },
  createdAt: log.createdAt,
});

export async function listAuditLogs(query) {
  const where = {
    action: query.action,
    courseId: query.courseId,
    ...(query.q && { OR: [{ actorName: contains(query.q) }, { targetName: contains(query.q) }] }),
  };
  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: NEWEST_FIRST, ...pagination(query) }),
    prisma.auditLog.count({ where }),
  ]);
  return { items: logs.map(toAuditLog), total };
}

export async function listLessonHistory(user, lessonId) {
  const { courseId } = await getAccessibleLesson(user, lessonId);
  const classIds = await getVisibleClassIds(user, courseId);
  const logs = await prisma.auditLog.findMany({
    where: { lessonId, ...(classIds && { classId: { in: classIds } }), action: { in: ['lesson_opened', 'lesson_closed'] } },
    orderBy: NEWEST_FIRST,
    take: LESSON_HISTORY_LIMIT,
  });
  return logs.map(toAuditLog);
}
