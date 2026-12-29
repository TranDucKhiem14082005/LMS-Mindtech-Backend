import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, parse } from '../../libraries/http.js';
import * as programs from './programs.service.js';

const createBody = z.object({ name: fields.name(100), description: fields.text(2000).optional() });
const updateBody = createBody.partial();
const programOrder = z.object({ programIds: z.array(fields.id).max(200) });
const courseOrder = z.object({ courseIds: z.array(fields.id).max(1000) });

export const programsRoutes = createRouter();
const adminOnly = requireRole('admin');

programsRoutes.get(
  '/programs',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await programs.listPrograms() });
  }),
);

programsRoutes.post(
  '/programs',
  adminOnly,
  handle(async (req, res) => {
    res.status(201).json({ data: await programs.createProgram(parse(createBody, req.body)) });
  }),
);

programsRoutes.put(
  '/programs/order',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await programs.reorderPrograms(parse(programOrder, req.body).programIds) });
  }),
);

programsRoutes.patch(
  '/programs/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await programs.updateProgram(req.params.id, parse(updateBody, req.body)) });
  }),
);

programsRoutes.delete(
  '/programs/:id',
  adminOnly,
  handle(async (req, res) => {
    await programs.deleteProgram(req.params.id);
    res.status(204).end();
  }),
);

programsRoutes.put(
  '/programs/:id/courses/order',
  adminOnly,
  handle(async (req, res) => {
    await programs.reorderCourses(req.params.id, parse(courseOrder, req.body).courseIds);
    res.status(204).end();
  }),
);
