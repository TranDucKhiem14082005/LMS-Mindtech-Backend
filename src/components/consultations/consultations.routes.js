import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import { createRequest, deleteRequest, listRequests, submitRequest, updateRequest } from './consultations.service.js';

const blankToNull = (value) => (typeof value === 'string' && value.trim() === '' ? null : value);

const submitBody = z.object({
  parentName: fields.name(100),
  studentName: fields.name(100),
  phone: z.string().trim().regex(/^\+?\d(?:[\s.-]?\d){8,11}$/, 'Số điện thoại không hợp lệ.'),
  email: z.preprocess(blankToNull, z.string().trim().toLowerCase().max(254).pipe(z.email('Email không hợp lệ.')).nullable()).optional(),
  message: fields.text(2000).optional(),
  courseId: z.preprocess(blankToNull, fields.id.nullable()).optional(),
});
const status = z.enum(['new', 'contacted', 'closed']);
const listParams = listQuery({ status: status.optional() }, { sorts: ['createdAt', '-createdAt'] });
const createBody = submitBody.extend({ status: status.optional(), note: fields.text(2000).optional() });
const updateBody = createBody.partial();

export const publicConsultationsRoutes = createRouter();
export const consultationsRoutes = createRouter();
const adminOnly = requireRole('admin');

publicConsultationsRoutes.post(
  '/public/consultation-requests',
  handle(async (req, res) => {
    // Ô ẩn trên form: người thật không thấy, chỉ bot điền.
    if (!req.body?.website) await submitRequest(parse(submitBody, req.body), req.ip);
    res.status(201).json({ data: { received: true } });
  }),
);

consultationsRoutes.get(
  '/consultation-requests',
  adminOnly,
  handle(async (req, res) => {
    const query = parse(listParams, req.query);
    sendPage(res, query, await listRequests(query));
  }),
);

consultationsRoutes.post(
  '/consultation-requests',
  adminOnly,
  handle(async (req, res) => {
    res.status(201).json({ data: await createRequest(parse(createBody, req.body)) });
  }),
);

consultationsRoutes.delete(
  '/consultation-requests/:id',
  adminOnly,
  handle(async (req, res) => {
    await deleteRequest(req.params.id);
    res.status(204).end();
  }),
);

consultationsRoutes.patch(
  '/consultation-requests/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await updateRequest(req.params.id, parse(updateBody, req.body)) });
  }),
);
