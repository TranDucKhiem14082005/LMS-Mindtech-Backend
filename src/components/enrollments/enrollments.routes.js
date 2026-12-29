import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import {
  createEnrollment,
  deleteEnrollment,
  listEnrollments,
  listOwnEnrollments,
  requestEnrollment,
  transferEnrollment,
  updateEnrollment,
} from './enrollments.service.js';

const status = z.enum(['pending', 'confirmed', 'granted', 'rejected', 'cancelled', 'revoked']);
const listParams = listQuery(
  {
    courseId: fields.id.optional(),
    studentId: fields.id.optional(),
    classId: fields.id.optional(),
    status: status.optional(),
    unassigned: z.enum(['true']).optional(),
  },
  { sorts: ['createdAt', '-createdAt'] },
);

const target = z.object({ courseId: fields.id, classId: fields.id.nullable().optional() });
const createBody = target.extend({ studentId: fields.id, grant: z.boolean().optional() });
const updateBody = z
  .object({ status: status.optional(), classId: fields.id.nullable().optional() })
  .refine((body) => body.status || body.classId !== undefined, 'Cần trạng thái hoặc lớp.');

export const enrollmentsRoutes = createRouter();
const adminOnly = requireRole('admin');
const studentOnly = requireRole('student');

enrollmentsRoutes.get(
  '/me/enrollments',
  studentOnly,
  handle(async (req, res) => {
    res.json({ data: await listOwnEnrollments(req.user) });
  }),
);

enrollmentsRoutes.post(
  '/me/enrollments',
  studentOnly,
  handle(async (req, res) => {
    const { courseId } = parse(z.object({ courseId: fields.id }), req.body);
    res.status(201).json({ data: await requestEnrollment(req.user, courseId) });
  }),
);

enrollmentsRoutes.get(
  '/enrollments',
  adminOnly,
  handle(async (req, res) => {
    const query = parse(listParams, req.query);
    sendPage(res, query, await listEnrollments(query));
  }),
);

enrollmentsRoutes.post(
  '/enrollments',
  adminOnly,
  handle(async (req, res) => {
    res.status(201).json({ data: await createEnrollment(req.user, parse(createBody, req.body)) });
  }),
);

enrollmentsRoutes.delete(
  '/enrollments/:id',
  adminOnly,
  handle(async (req, res) => {
    await deleteEnrollment(req.params.id);
    res.status(204).end();
  }),
);

enrollmentsRoutes.patch(
  '/enrollments/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await updateEnrollment(req.user, req.params.id, parse(updateBody, req.body)) });
  }),
);

enrollmentsRoutes.post(
  '/enrollments/:id/transfer',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await transferEnrollment(req.user, req.params.id, parse(target, req.body)) });
  }),
);
