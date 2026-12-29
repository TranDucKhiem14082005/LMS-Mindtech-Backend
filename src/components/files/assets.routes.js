import { z } from 'zod';
import { getAccessibleLesson, requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, parse } from '../../libraries/http.js';
import { createAsset, deleteAsset, getReadableAsset, reorderAssets, updateAsset } from './assets.service.js';
import { sendObject } from './downloads.js';
import { receiveFile } from './uploads.js';

const isSafeLink = (value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
};
const linkBody = z.object({
  type: z.literal('video_link'),
  externalUrl: z.string().trim().max(2000).refine(isSafeLink, 'Liên kết phải bắt đầu bằng https://.'),
  name: fields.name(255),
});
const orderBody = z.object({ assetIds: z.array(fields.id).max(1000) });
const updateBody = linkBody.omit({ type: true }).partial();
const uploadFields = z.object({ name: fields.optionalText(255).optional() });

export const assetsRoutes = createRouter();
const adminOnly = requireRole('admin');

assetsRoutes.post(
  '/lessons/:id/assets',
  adminOnly,
  handle(async (req, res) => {
    const lesson = await getAccessibleLesson(req.user, req.params.id);
    if (req.is('json')) {
      return res.status(201).json({ data: await createAsset(lesson, parse(linkBody, req.body)) });
    }
    const asset = await receiveFile(req, { folder: 'assets', types: ['image', 'video', 'document'] }, (file) => {
      const { name } = parse(uploadFields, file.fields);
      return createAsset(lesson, {
        type: file.type,
        objectKey: file.key,
        name: name ?? file.name.slice(-255),
        mime: file.mime,
        size: file.size,
      });
    });
    res.status(201).json({ data: asset });
  }),
);

assetsRoutes.put(
  '/lessons/:id/assets/order',
  adminOnly,
  handle(async (req, res) => {
    const lesson = await getAccessibleLesson(req.user, req.params.id);
    await reorderAssets(lesson.id, parse(orderBody, req.body).assetIds);
    res.status(204).end();
  }),
);

assetsRoutes.patch(
  '/assets/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await updateAsset(req.params.id, parse(updateBody, req.body)) });
  }),
);

assetsRoutes.delete(
  '/assets/:id',
  adminOnly,
  handle(async (req, res) => {
    await deleteAsset(req.params.id);
    res.status(204).end();
  }),
);

// Tên hiển thị do Admin đặt có thể thiếu đuôi, khiến máy học sinh không mở được tệp tải về.
function downloadName({ name, objectKey }) {
  const extension = objectKey.slice(objectKey.lastIndexOf('.'));
  return name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`;
}

assetsRoutes.get(
  '/assets/:id/content',
  handle(async (req, res) => {
    const asset = await getReadableAsset(req.user, req.params.id);
    await sendObject(req, res, {
      key: asset.objectKey,
      name: downloadName(asset),
      isAttachment: asset.type === 'document' && asset.mime !== 'application/pdf',
    });
  }),
);
