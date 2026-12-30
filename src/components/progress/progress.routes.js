import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { sendCsv } from '../../libraries/csv.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import { exportLessonStats, exportStudents, getLessonStats, getStudentProgress, listLessonStudents, listStudents } from './progress.service.js';

const classParams = z.object({ classId: fields.id.optional() });
const studentsParams = listQuery(
  {
    classId: fields.id.optional(),
    unassigned: z.enum(['true']).optional(),
    progress: z.enum(['not_started', 'in_progress', 'completed']).optional(),
    includeRevoked: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => value === 'true'),
  },
  { defaultSort: 'name' },
);

const lessonStudentsParams = listQuery({
  classId: fields.id.optional(),
  state: z.enum(['not_started', 'in_progress', 'completed']).optional(),
}).omit({ sort: true });

const exportParams = studentsParams.omit({ page: true, pageSize: true });

export const progressRoutes = createRouter();
const adminOnly = requireRole('admin');
const staffOnly = requireRole('admin', 'teacher');

progressRoutes.get(
  '/courses/:id/students/export',
  adminOnly,
  handle(async (req, res) => {
    const { filename, rows } = await exportStudents(req.user, req.params.id, parse(exportParams, req.query));
    sendCsv(res, filename, rows);
  }),
);

progressRoutes.get(
  '/courses/:id/lesson-stats/export',
  adminOnly,
  handle(async (req, res) => {
    const { filename, rows } = await exportLessonStats(req.user, req.params.id, parse(classParams, req.query));
    sendCsv(res, filename, rows);
  }),
);

progressRoutes.get(
  '/courses/:id/students',
  staffOnly,
  handle(async (req, res) => {
    const query = parse(studentsParams, req.query);
    sendPage(res, query, await listStudents(req.user, req.params.id, query));
  }),
);

progressRoutes.get(
  '/lessons/:id/students',
  staffOnly,
  handle(async (req, res) => {
    const query = parse(lessonStudentsParams, req.query);
    sendPage(res, query, await listLessonStudents(req.user, req.params.id, query));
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
    res.json({ data: await getLessonStats(req.user, req.params.id, parse(classParams, req.query)) });
  }),
);
