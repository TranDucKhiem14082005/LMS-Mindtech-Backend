import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import busboy from 'busboy';
import { AppError, badRequest, fileTooLarge, invalidField, unsupportedFile } from '../../libraries/errors.js';
import { cleanText } from '../../libraries/http.js';
import { putObject, removeObject } from '../../libraries/storage.js';
import { FileInspector } from './file-inspector.js';
import { SIZE_LIMITS, findFileType } from './file-types.js';

const MULTIPART_OVERHEAD = 64 * 1024;
const malformed = () => badRequest('Dữ liệu tải lên không hợp lệ hoặc bị gián đoạn.');

async function storeFile(stream, filename, { folder, types }) {
  const fileType = findFileType(filename, types);
  if (!fileType) throw unsupportedFile();

  const inspector = new FileInspector(fileType);
  const key = `${folder}/${randomUUID()}.${fileType.extension}`;
  const [inspected, stored] = await Promise.allSettled([
    pipeline(stream, inspector),
    putObject(key, inspector, fileType.mime).catch((error) => {
      inspector.destroy(error);
      throw error;
    }),
  ]);
  if (inspected.status === 'rejected' || stored.status === 'rejected') {
    await removeObject(key);
    throw inspected.reason instanceof AppError ? inspected.reason : (stored.reason ?? inspected.reason);
  }
  return { key, name: filename, type: fileType.type, mime: fileType.mime, size: inspector.byteCount };
}

function readMultipart(req, options) {
  let parser;
  try {
    parser = busboy({
      headers: req.headers,
      defParamCharset: 'utf8',
      limits: { files: 1, fields: 5, fieldSize: 2000, parts: 6 },
    });
  } catch {
    throw badRequest('Yêu cầu phải là multipart/form-data có trường file.');
  }

  return new Promise((resolve, reject) => {
    const formFields = {};
    let upload;
    let isFailed = false;

    const fail = async (error) => {
      if (isFailed) return;
      isFailed = true;
      req.unpipe(parser);
      req.resume();
      parser.destroy();
      const file = await upload?.catch(() => null);
      if (file) await removeObject(file.key);
      reject(error);
    };

    parser.on('field', (name, value) => {
      formFields[name] = cleanText(value);
    });
    parser.on('file', (field, stream, { filename }) => {
      if (field !== 'file' || !filename) {
        stream.resume();
        return;
      }
      upload = storeFile(stream, cleanText(filename), options);
      upload.catch(fail);
    });
    parser.on('filesLimit', () => fail(badRequest('Mỗi lần chỉ tải lên một tệp.')));
    parser.on('error', () => fail(malformed()));
    parser.on('close', () => {
      if (isFailed) return;
      if (!upload) return reject(invalidField('file', 'Chưa chọn tệp.'));
      upload.then((file) => resolve({ ...file, fields: formFields }), () => {});
    });
    req.on('close', () => {
      if (!req.complete) parser.destroy(malformed());
    });
    req.pipe(parser);
  });
}

// save ghi vào DB; nếu save lỗi thì tệp vừa tải lên phải được dọn.
export async function receiveFile(req, options, save) {
  const maxBytes = Math.max(...options.types.map((type) => SIZE_LIMITS[type]));
  if (Number(req.get('content-length')) > maxBytes + MULTIPART_OVERHEAD) {
    req.resume();
    throw fileTooLarge(`Tệp quá lớn. Dung lượng tối đa là ${maxBytes / 1024 / 1024} MB.`);
  }
  const file = await readMultipart(req, options);
  try {
    return await save(file);
  } catch (error) {
    await removeObject(file.key);
    throw error;
  }
}
