import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import {
  changeStatus,
  createEnrollment,
  deleteEnrollment,
  listEnrollments,
  listOwnEnrollments,
  requestEnrollment,
} from './enrollments.service.js';

const status = z.enum(['pending', 'confirmed', 'granted', 'rejected', 'cancelled', 'revoked']);
const listParams = listQuery(
  { courseId: fields.id.optional(), studentId: fields.id.optional(), status: status.optional() },
  { sorts: ['createdAt', '-createdAt'] },
);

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
    const body = parse(z.object({ studentId: fields.id, courseId: fields.id }), req.body);
    res.status(201).json({ data: await createEnrollment(body) });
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
    const body = parse(z.object({ status }), req.body);
    res.json({ data: await changeStatus(req.user, req.params.id, body.status) });
  }),
);
