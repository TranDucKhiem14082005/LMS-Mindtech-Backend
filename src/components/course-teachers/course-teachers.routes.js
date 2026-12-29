import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, parse } from '../../libraries/http.js';
import { assignTeacher, listTeachers, revokeTeacher } from './course-teachers.service.js';

export const courseTeachersRoutes = createRouter();
const adminOnly = requireRole('admin');

courseTeachersRoutes.get(
  '/courses/:id/teachers',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await listTeachers(req.user, req.params.id) });
  }),
);

courseTeachersRoutes.post(
  '/courses/:id/teachers',
  adminOnly,
  handle(async (req, res) => {
    const { teacherId } = parse(z.object({ teacherId: fields.id }), req.body);
    res.status(201).json({ data: await assignTeacher(req.user, req.params.id, teacherId) });
  }),
);

courseTeachersRoutes.delete(
  '/courses/:id/teachers/:teacherId',
  adminOnly,
  handle(async (req, res) => {
    await revokeTeacher(req.user, req.params.id, req.params.teacherId);
    res.status(204).end();
  }),
);
