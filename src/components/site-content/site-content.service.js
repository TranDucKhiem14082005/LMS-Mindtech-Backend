import { badRequest, notFound } from '../../libraries/errors.js';
import { parse } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';
import { removeObject } from '../../libraries/storage.js';
import { SECTIONS } from './site-content.schema.js';

// Ảnh vừa tải lên có thể chưa kịp lưu vào trang nào, nên chỉ dọn ảnh bỏ không quá một ngày.
const UNUSED_IMAGE_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const include = { updatedBy: { select: { id: true, fullName: true } } };

const toSection = ({ key, content, updatedAt, updatedBy }) => ({ key, content, updatedAt, updatedBy });

function findImages(value, path = []) {
  if (Array.isArray(value)) return value.flatMap((item, index) => findImages(item, [...path, index]));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => findImages(item, [...path, key]));
  return ['image', 'logo'].includes(path.at(-1)) && UUID.test(value) ? [{ id: value, field: path.join('.') }] : [];
}

async function assertImages(tx, content) {
  const images = findImages(content);
  const found = await tx.siteImage.findMany({ where: { id: { in: images.map(({ id }) => id) } }, select: { id: true } });
  const known = new Set(found.map(({ id }) => id));
  const missing = images.filter(({ id }) => !known.has(id));
  if (missing.length > 0) {
    throw badRequest('Dữ liệu không hợp lệ.', missing.map(({ field }) => ({ field, message: 'Ảnh không còn tồn tại, hãy tải lại ảnh.' })));
  }
}

async function takeUnusedImages(tx) {
  const sections = await tx.siteSection.findMany({ select: { content: true } });
  const used = sections.flatMap(({ content }) => findImages(content).map(({ id }) => id));
  const where = { id: { notIn: used }, createdAt: { lt: new Date(Date.now() - UNUSED_IMAGE_MS) } };
  const unused = await tx.siteImage.findMany({ where });
  await tx.siteImage.deleteMany({ where: { id: { in: unused.map(({ id }) => id) } } });
  return unused.map(({ objectKey }) => objectKey);
}

async function change(work) {
  const { result, unused } = await prisma.$transaction(async (tx) => {
    // Khóa để lần lưu khác không dùng lại ảnh đang bị dọn.
    await tx.$executeRaw`LOCK TABLE site_sections IN SHARE ROW EXCLUSIVE MODE`;
    return { result: await work(tx), unused: await takeUnusedImages(tx) };
  });
  await Promise.all(unused.map(removeObject));
  return result;
}

function assertKey(key) {
  if (!Object.hasOwn(SECTIONS, key)) throw notFound('Không tìm thấy phần nội dung này.');
}

export async function listSections() {
  return (await prisma.siteSection.findMany({ include, orderBy: { key: 'asc' } })).map(toSection);
}

export async function saveSection(user, key, body) {
  assertKey(key);
  const content = parse(SECTIONS[key], body);
  return change(async (tx) => {
    await assertImages(tx, content);
    const data = { content, updatedById: user.id, updatedAt: new Date() };
    return toSection(await tx.siteSection.upsert({ where: { key }, create: { key, ...data }, update: data, include }));
  });
}

export async function resetSection(key) {
  assertKey(key);
  await change((tx) => tx.siteSection.deleteMany({ where: { key } }));
}

export async function createImage(objectKey) {
  const { id } = await prisma.siteImage.create({ data: { objectKey } });
  return { id };
}

export async function getImageKey(id) {
  const image = await prisma.siteImage.findUnique({ where: { id } });
  if (!image) throw notFound('Không tìm thấy ảnh.');
  return image.objectKey;
}
