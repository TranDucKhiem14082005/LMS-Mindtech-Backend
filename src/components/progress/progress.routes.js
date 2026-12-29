import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import { getLessonStats, getStudentProgress, listStudents } from './progress.service.js';

const studentsParams = listQuery(
  {
    progress: z.enum(['not_started', 'in_progress', 'completed']).optional(),
    includeRevoked: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => value === 'true'),
  },
  { defaultSort: 'name' },
);

export const progressRoutes = createRouter();
const staffOnly = requireRole('admin', 'teacher');

progressRoutes.get(
  '/courses/:id/students',
  staffOnly,
  handle(async (req, res) => {
    const query = parse(studentsParams, req.query);
    sendPage(res, query, await listStudents(req.user, req.params.id, query));
  }),
);

progressRoutes.get(
  '/courses/:id/progress',
  handle(async (req, res) => {
    const { studentId } = parse(z.object({ studentId: fields.id.optional() }), req.query);
    res.json({ data: await getStudentProgress(req.user, req.params.id, studentId) });
  }),
);

progressRoutes.get(
  '/courses/:id/lesson-stats',
  staffOnly,
  handle(async (req, res) => {
    res.json({ data: await getLessonStats(req.user, req.params.id) });
  }),
);
