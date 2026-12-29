import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import { listAuditLogs, listLessonHistory } from './audit-logs.service.js';

const action = z.enum([
  'enrollment_granted',
  'enrollment_revoked',
  'teacher_assigned',
  'teacher_revoked',
  'question_permission_granted',
  'question_permission_revoked',
  'lesson_opened',
  'lesson_closed',
  'class_teacher_assigned',
  'class_teacher_removed',
  'student_class_changed',
]);
const listParams = listQuery({ action: action.optional(), courseId: fields.id.optional() }, { sorts: ['-createdAt'] });

export const auditLogsRoutes = createRouter();

auditLogsRoutes.get(
  '/audit-logs',
  requireRole('admin'),
  handle(async (req, res) => {
    const query = parse(listParams, req.query);
    sendPage(res, query, await listAuditLogs(query));
  }),
);

auditLogsRoutes.get(
  '/lessons/:id/history',
  requireRole('admin', 'teacher'),
  handle(async (req, res) => {
    res.json({ data: await listLessonHistory(req.user, req.params.id) });
  }),
);
