import { z } from 'zod';
import { getAccessibleCourse, requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import { sendObject } from '../files/downloads.js';
import { receiveFile } from '../files/uploads.js';
import { listCategories } from './courses.repository.js';
import * as courses from './courses.service.js';

const status = z.enum(['draft', 'active', 'inactive']);
const createBody = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{1,50}$/, 'Mã khóa học dài 1-50 ký tự, chỉ gồm chữ không dấu, số, dấu chấm, _ và -.'),
  name: fields.name(200),
  category: fields.optionalText(100).optional(),
  description: fields.text(20_000).optional(),
  objectives: fields.text(20_000).optional(),
  audience: fields.text(20_000).optional(),
  prerequisites: fields.text(20_000).optional(),
  overview: fields.text(50_000).optional(),
  status: status.optional(),
  isPublic: z.boolean().optional(),
});
const updateBody = createBody.partial();
const listParams = listQuery({ status: status.optional(), category: z.string().trim().max(100).optional() });

export const coursesRoutes = createRouter();
const adminOnly = requireRole('admin');

coursesRoutes.get(
  '/courses',
  handle(async (req, res) => {
    const query = parse(listParams, req.query);
    sendPage(res, query, await courses.listCourses(req.user, query));
  }),
);

coursesRoutes.get(
  '/courses/categories',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await listCategories() });
  }),
);

coursesRoutes.post(
  '/courses',
  adminOnly,
  handle(async (req, res) => {
    res.status(201).json({ data: await courses.createCourse(req.user, parse(createBody, req.body)) });
  }),
);

coursesRoutes.get(
  '/courses/:id',
  handle(async (req, res) => {
    res.json({ data: await courses.getCourse(req.user, req.params.id) });
  }),
);

coursesRoutes.patch(
  '/courses/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await courses.updateCourse(req.user, req.params.id, parse(updateBody, req.body)) });
  }),
);

coursesRoutes.delete(
  '/courses/:id',
  adminOnly,
  handle(async (req, res) => {
    await courses.deleteCourse(req.params.id);
    res.status(204).end();
  }),
);

coursesRoutes.delete(
  '/courses/:id/thumbnail',
  adminOnly,
  handle(async (req, res) => {
    await courses.setThumbnail(req.user, req.params.id, null);
    res.status(204).end();
  }),
);

coursesRoutes.put(
  '/courses/:id/thumbnail',
  adminOnly,
  handle(async (req, res) => {
    const { id } = await getAccessibleCourse(req.user, req.params.id);
    const course = await receiveFile(req, { folder: 'thumbnails', types: ['image'] }, (file) =>
      courses.setThumbnail(req.user, id, file.key),
    );
    res.json({ data: course });
  }),
);

coursesRoutes.get(
  '/courses/:id/thumbnail',
  handle(async (req, res) => {
    const course = await getAccessibleCourse(req.user, req.params.id);
    await sendObject(req, res, { key: course.thumbnailKey });
  }),
);
