import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, parse } from '../../libraries/http.js';
import * as lessons from './lessons.service.js';

const createBody = z.object({
  title: fields.name(200),
  content: fields.text(200_000).optional(),
  practiceGuide: fields.text(100_000).optional(),
  isActive: z.boolean().optional(),
  completeOnView: z.boolean().optional(),
});
const updateBody = createBody.partial().extend({
  quizQuestionCount: z
    .number()
    .int('Số câu phải là số nguyên.')
    .min(1, 'Số câu từ 1 đến 1000.')
    .max(1000, 'Số câu từ 1 đến 1000.')
    .nullable()
    .optional(),
});
const orderBody = z.object({ lessonIds: z.array(fields.id).max(1000) });

export const lessonsRoutes = createRouter();
const adminOnly = requireRole('admin');

lessonsRoutes.get(
  '/courses/:id/lessons',
  handle(async (req, res) => {
    res.json({ data: await lessons.listLessons(req.user, req.params.id) });
  }),
);

lessonsRoutes.post(
  '/courses/:id/lessons',
  adminOnly,
  handle(async (req, res) => {
    res.status(201).json({ data: await lessons.createLesson(req.user, req.params.id, parse(createBody, req.body)) });
  }),
);

lessonsRoutes.put(
  '/courses/:id/lessons/order',
  adminOnly,
  handle(async (req, res) => {
    const { lessonIds } = parse(orderBody, req.body);
    res.json({ data: await lessons.reorderLessons(req.user, req.params.id, lessonIds) });
  }),
);

lessonsRoutes.get(
  '/lessons/:id',
  handle(async (req, res) => {
    res.json({ data: await lessons.viewLesson(req.user, req.params.id) });
  }),
);

lessonsRoutes.patch(
  '/lessons/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await lessons.updateLesson(req.user, req.params.id, parse(updateBody, req.body)) });
  }),
);

lessonsRoutes.delete(
  '/lessons/:id',
  adminOnly,
  handle(async (req, res) => {
    await lessons.deleteLesson(req.params.id);
    res.status(204).end();
  }),
);

lessonsRoutes.post(
  '/lessons/:id/open',
  requireRole('teacher'),
  handle(async (req, res) => {
    res.json({ data: await lessons.openLesson(req.user, req.params.id) });
  }),
);

lessonsRoutes.post(
  '/lessons/:id/close',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await lessons.closeLesson(req.user, req.params.id) });
  }),
);
