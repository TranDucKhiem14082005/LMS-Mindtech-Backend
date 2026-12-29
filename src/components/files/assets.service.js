import { getAccessibleLesson } from '../../libraries/access-policy.js';
import { invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { assertSameIds } from '../../libraries/same-ids.js';
import { removeObject } from '../../libraries/storage.js';
import { lockLessonForChange } from '../lessons/completion.repository.js';
import { notifyContentAdded } from '../notifications/notifications.repository.js';

export const toAsset = ({ id, type, name, mime, size, externalUrl }) => ({
  id,
  type,
  name,
  mime,
  size,
  externalUrl,
});

export const createAsset = (lesson, data) =>
  prisma.$transaction(async (tx) => {
    await lockLessonForChange(tx, lesson.id);
    const { _max } = await tx.lessonAsset.aggregate({ where: { lessonId: lesson.id }, _max: { position: true } });
    const asset = await tx.lessonAsset.create({
      data: { lessonId: lesson.id, ...data, position: (_max.position ?? 0) + 1 },
    });
    if (lesson.openedAt && lesson.isActive) await notifyContentAdded(tx, lesson);
    return toAsset(asset);
  });

async function findAsset(id) {
  const asset = await prisma.lessonAsset.findUnique({ where: { id } });
  if (!asset) throw notFound('Không tìm thấy tệp.');
  return asset;
}

export async function reorderAssets(lessonId, assetIds) {
  await prisma.$transaction(async (tx) => {
    await lockLessonForChange(tx, lessonId);
    const existing = await tx.lessonAsset.findMany({ where: { lessonId }, select: { id: true } });
    assertSameIds(existing, assetIds, 'assetIds', 'Danh sách phải gồm đủ mọi tệp của bài, không trùng.');
    await tx.$executeRaw`
      UPDATE lesson_assets a SET position = o.position
      FROM unnest(${assetIds}::uuid[]) WITH ORDINALITY AS o(id, position)
      WHERE a.id = o.id`;
  });
}

export async function updateAsset(id, data) {
  const asset = await findAsset(id);
  if (data.externalUrl && asset.type !== 'video_link') {
    throw invalidField('externalUrl', 'Chỉ link video mới đổi được địa chỉ.');
  }
  return toAsset(await prisma.lessonAsset.update({ where: { id }, data }));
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
