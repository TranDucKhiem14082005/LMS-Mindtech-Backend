import express from 'express';
import { z } from 'zod';
import { badRequest, notFound } from './errors.js';

z.config(z.locales.vi());

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function createRouter() {
  const router = express.Router();
  const checkId = (req, res, next, value) => next(UUID.test(value) ? undefined : notFound());
  for (const name of ['id', 'teacherId', 'lessonId', 'changeId']) router.param(name, checkId);
  return router;
}

export function parse(schema, input) {
  const result = schema.safeParse(input ?? {});
  if (result.success) return result.data;
  throw badRequest(
    'Dữ liệu không hợp lệ.',
    result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
  );
}

// PostgreSQL không lưu được ký tự NUL; NFC để tìm kiếm tiếng Việt khớp với mọi bộ gõ.
export const cleanText = (value) => value.replaceAll('\0', '').normalize('NFC');
export const jsonReviver = (key, value) => (typeof value === 'string' ? cleanText(value) : value);

export const fields = {
  id: z.string().toLowerCase().regex(UUID, 'Mã định danh không hợp lệ.'),
  name: (max = 200) =>
    z.string().trim().min(1, 'Không được để trống.').max(max, `Tối đa ${max} ký tự.`),
  text: (max) =>
    z
      .string()
      .max(max, `Tối đa ${max} ký tự.`)
      .nullable()
      .transform((value) => value ?? ''),
  date: z.iso
    .date('Ngày không hợp lệ.')
    .nullable()
    .transform((value) => value && new Date(value)),
  optionalText: (max) =>
    z
      .string()
      .trim()
      .max(max, `Tối đa ${max} ký tự.`)
      .nullable()
      .transform((value) => value || null),
};

const SORTS = ['name', '-name', 'createdAt', '-createdAt'];

export const listQuery = (shape = {}, { sorts = SORTS, defaultSort = '-createdAt' } = {}) =>
  z.object({
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    q: z
      .string()
      .max(200)
      .transform((value) => cleanText(value).trim())
      .optional(),
    sort: z.enum(sorts).default(defaultSort),
    ...shape,
  });

export const pagination = ({ page, pageSize }) => ({ skip: (page - 1) * pageSize, take: pageSize });

export function orderBy(sort, nameField) {
  const direction = sort.startsWith('-') ? 'desc' : 'asc';
  const field = sort.replace('-', '') === 'name' ? nameField : 'createdAt';
  return [{ [field]: direction }, { id: 'asc' }];
}

export const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');
export const contains = (value) => ({ contains: escapeLike(value), mode: 'insensitive' });

export const sendPage = (res, { page, pageSize }, { items, total }) =>
  res.json({ data: items, meta: { page, pageSize, total } });
