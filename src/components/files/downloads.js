import { pipeline } from 'node:stream/promises';
import { create as contentDisposition } from 'content-disposition';
import parseRange from 'range-parser';
import { notFound } from '../../libraries/errors.js';
import { getObjectStream, statObject } from '../../libraries/storage.js';

function selectRange(req, res, { size, etag }) {
  const header = req.get('range');
  const ifRange = req.get('if-range');
  if (!header || (ifRange && ifRange !== etag)) return null;
  const ranges = parseRange(size, header);
  if (ranges === -1) return 'unsatisfiable';
  // Nhiều khoảng trong một request: trả cả tệp, RFC 9110 cho phép bỏ qua Range.
  return Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1 ? ranges[0] : null;
}

export async function sendObject(req, res, { key, name, isAttachment = false, isPublic = false }) {
  const object = key && (await statObject(key));
  if (!object) throw notFound('Không tìm thấy tệp.');

  res.set({
    'Accept-Ranges': 'bytes',
    'Cache-Control': `${isPublic ? 'public' : 'private'}, no-cache`,
    'Content-Security-Policy': "frame-ancestors 'self'",
    ETag: object.etag,
  });
  if (name) {
    res.set('Content-Disposition', contentDisposition(name, { type: isAttachment ? 'attachment' : 'inline' }));
  }
  if (req.fresh) return res.status(304).end();

  const range = selectRange(req, res, object);
  if (range === 'unsatisfiable') {
    return res.status(416).set('Content-Range', `bytes */${object.size}`).end();
  }
  if (range) res.status(206).set('Content-Range', `bytes ${range.start}-${range.end}/${object.size}`);
  res.set({
    'Content-Type': object.mime,
    'Content-Length': String(range ? range.end - range.start + 1 : object.size),
  });
  if (req.method === 'HEAD') return res.end();

  const stream = await getObjectStream(key, range);
  try {
    await pipeline(stream, res);
  } catch (error) {
    // Trình phát video thường ngắt kết nối giữa chừng khi tua.
    if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
  }
}
