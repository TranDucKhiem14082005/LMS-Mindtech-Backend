import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { forbidden } from '../../libraries/errors.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import { passwordSchema } from '../auth/passwords.js';
import { sendObject } from '../files/downloads.js';
import { receiveFile } from '../files/uploads.js';
import { toUser } from './users.dto.js';
import * as users from './users.service.js';

const role = z.enum(['admin', 'teacher', 'student']);
const status = z.enum(['active', 'locked']);
const emptyToNull = (value) => (typeof value === 'string' && value.trim() === '' ? null : value);

export const profileFields = {
  fullName: fields.name(120),
  email: z
    .preprocess(emptyToNull, z.string().trim().toLowerCase().max(254).pipe(z.email('Email không hợp lệ.')).nullable())
    .optional(),
  username: z
    .preprocess(
      emptyToNull,
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9._-]{3,50}$/, 'Tên đăng nhập dài 3-50 ký tự, chỉ gồm a-z, 0-9, dấu chấm, _ và -.')
        .nullable(),
    )
    .optional(),
  phone: z
    .preprocess(
      emptyToNull,
      z
        .string()
        .trim()
        .regex(/^\+?[0-9 .()-]{6,20}$/, 'Số điện thoại không hợp lệ.')
        .nullable(),
    )
    .optional(),
};
const createBody = z.object({ ...profileFields, password: passwordSchema, role });
const updateBody = z.object({ ...profileFields, role, status }).partial();
const listParams = listQuery({ role: role.optional(), status: z.enum(['pending', ...status.options]).optional() });

export const usersRoutes = createRouter();
const adminOnly = requireRole('admin');

usersRoutes.get(
  '/users',
  adminOnly,
  handle(async (req, res) => {
    const query = parse(listParams, req.query);
    sendPage(res, query, await users.listUsers(query));
  }),
);

usersRoutes.post(
  '/users',
  adminOnly,
  handle(async (req, res) => {
    res.status(201).json({ data: await users.createUser(parse(createBody, req.body)) });
  }),
);

usersRoutes.get(
  '/users/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: toUser(await users.findUser(req.params.id)) });
  }),
);

usersRoutes.patch(
  '/users/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await users.updateUser(req.params.id, parse(updateBody, req.body)) });
  }),
);

usersRoutes.delete(
  '/users/:id',
  adminOnly,
  handle(async (req, res) => {
    await users.deleteUser(req.user, req.params.id);
    res.status(204).end();
  }),
);

usersRoutes.post(
  '/users/:id/reset-password',
  adminOnly,
  handle(async (req, res) => {
    await users.resetPassword(req.params.id, parse(z.object({ password: passwordSchema }), req.body).password);
    res.status(204).end();
  }),
);

usersRoutes.put(
  '/users/:id/avatar',
  adminOnly,
  handle(async (req, res) => {
    await users.findUser(req.params.id);
    const user = await receiveFile(req, { folder: 'avatars', types: ['image'] }, (file) =>
      users.setAvatar(req.params.id, file.key),
    );
    res.json({ data: user });
  }),
);

usersRoutes.delete(
  '/users/:id/avatar',
  adminOnly,
  handle(async (req, res) => {
    await users.removeAvatar(req.params.id);
    res.status(204).end();
  }),
);

usersRoutes.get(
  '/users/:id/avatar',
  handle(async (req, res) => {
    if (req.user.role !== 'admin' && req.user.id !== req.params.id) throw forbidden();
    const user = await users.findUser(req.params.id);
    await sendObject(req, res, { key: user.avatarKey });
  }),
);
