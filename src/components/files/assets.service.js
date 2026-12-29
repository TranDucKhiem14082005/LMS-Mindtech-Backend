import { getAccessibleLesson } from '../../libraries/access-policy.js';
import { notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { removeObject } from '../../libraries/storage.js';

export const toAsset = ({ id, type, name, mime, size, externalUrl }) => ({
  id,
  type,
  name,
  mime,
  size,
  externalUrl,
});

export const createAsset = async (lessonId, data) =>
  toAsset(await prisma.lessonAsset.create({ data: { lessonId, ...data } }));

async function findAsset(id) {
  const asset = await prisma.lessonAsset.findUnique({ where: { id } });
  if (!asset) throw notFound('Không tìm thấy tệp.');
  return asset;
}

export async function deleteAsset(id) {
  const asset = await findAsset(id);
  await prisma.lessonAsset.delete({ where: { id } });
  await removeObject(asset.objectKey);
}

export async function getReadableAsset(user, id) {
  const asset = await findAsset(id);
  await getAccessibleLesson(user, asset.lessonId);
  if (!asset.objectKey) throw notFound('Không tìm thấy tệp.');
  return asset;
}
