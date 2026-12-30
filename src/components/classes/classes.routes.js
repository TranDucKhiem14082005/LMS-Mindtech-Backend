import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import * as classes from './classes.service.js';

const createBody = z.object({
  name: fields.name(100),
  status: z.enum(['upcoming', 'active', 'finished']).optional(),
  startDate: fields.date.optional(),
  endDate: fields.date.optional(),
  note: fields.text(2000).optional(),
  teacherIds: z.array(fields.id).max(20).optional(),
});
const updateBody = createBody.partial();
const MAX_OPENINGS = 500;
const openBody = z
  .object({ lessonIds: z.array(fields.id).min(1, 'Chọn ít nhất một bài.'), classIds: z.array(fields.id).min(1, 'Chọn ít nhất một lớp.') })
  .refine(({ lessonIds, classIds }) => lessonIds.length * classIds.length <= MAX_OPENINGS, { path: ['lessonIds'], message: 'Chọn ít bài hoặc ít lớp hơn cho mỗi lần mở.' });
const searchParams = listQuery({
  status: z.enum(['upcoming', 'active', 'finished']).optional(),
  courseId: fields.id.optional(),
  needs: z.enum(['teacher', 'schedule']).optional(),
}).omit({ sort: true });

export const classesRoutes = createRouter();
const adminOnly = requireRole('admin');
const staffOnly = requireRole('admin', 'teacher');

classesRoutes.get(
  '/courses/:id/classes',
  staffOnly,
  handle(async (req, res) => {
    res.json({ data: await classes.listClasses(req.user, req.params.id) });
  }),
);

classesRoutes.post(
  '/courses/:id/classes',
  adminOnly,
  handle(async (req, res) => {
    res.status(201).json({ data: await classes.createClass(req.user, req.params.id, parse(createBody, req.body)) });
  }),
);

classesRoutes.get(
  '/classes',
  adminOnly,
  handle(async (req, res) => {
    const query = parse(searchParams, req.query);
    sendPage(res, query, await classes.searchClasses(query));
  }),
);

classesRoutes.post(
  '/courses/:id/lessons/open',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await classes.openLessons(req.user, req.params.id, parse(openBody, req.body)) });
  }),
);

classesRoutes.get(
  '/classes/:id',
  staffOnly,
  handle(async (req, res) => {
    res.json({ data: await classes.getClass(req.user, req.params.id) });
  }),
);

classesRoutes.patch(
  '/classes/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await classes.updateClass(req.user, req.params.id, parse(updateBody, req.body)) });
  }),
);

classesRoutes.delete(
  '/classes/:id',
  adminOnly,
  handle(async (req, res) => {
    await classes.deleteClass(req.params.id);
    res.status(204).end();
  }),
);

classesRoutes.post(
  '/classes/:id/lessons/:lessonId/open',
  staffOnly,
  handle(async (req, res) => {
    res.json({ data: await classes.openLesson(req.user, req.params.id, req.params.lessonId) });
  }),
);

classesRoutes.post(
  '/classes/:id/lessons/:lessonId/close',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await classes.closeLesson(req.user, req.params.id, req.params.lessonId) });
  }),
);
