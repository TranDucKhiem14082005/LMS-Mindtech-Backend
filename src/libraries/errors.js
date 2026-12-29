import { Prisma } from '@prisma/client';
import { logger } from './logger.js';

export class AppError extends Error {
  constructor(status, code, message, { details, headers } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

export const badRequest = (message, details) => new AppError(400, 'VALIDATION_ERROR', message, { details });
export const invalidField = (field, message) => badRequest(message, [{ field, message }]);
export const unauthenticated = () =>
  new AppError(401, 'UNAUTHENTICATED', 'Bạn chưa đăng nhập hoặc phiên đã hết hạn.');
export const forbidden = (message = 'Bạn không có quyền thực hiện thao tác này.') =>
  new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = 'Không tìm thấy dữ liệu yêu cầu.') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (message, details) => new AppError(409, 'CONFLICT', message, { details });
export const inUse = (message) => new AppError(409, 'IN_USE', message);
export const fileTooLarge = (message = 'Tệp quá lớn.') => new AppError(413, 'FILE_TOO_LARGE', message);
export const unsupportedFile = (message = 'Loại tệp không được hỗ trợ.') =>
  new AppError(415, 'UNSUPPORTED_FILE', message);

// Khóa ngoại RESTRICT chặn xóa dữ liệu đã có lịch sử, kể cả khi lịch sử vừa phát sinh cùng lúc.
export async function blockWhenInUse(message, remove) {
  try {
    return await remove();
  } catch (error) {
    if (error.code === 'P2003') throw inUse(message);
    throw error;
  }
}

const UNIQUE_MESSAGES = [
  ['email', 'Email đã được sử dụng.'],
  ['username', 'Tên đăng nhập đã được sử dụng.'],
  ['code', 'Mã khóa học đã tồn tại.'],
  ['course_id,lower(name)', 'Khóa học này đã có lớp trùng tên.', 'name'],
  ['lower(name)', 'Tên chương trình đã tồn tại.', 'name'],
];

function translate(error) {
  if (error instanceof AppError) return error;
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      const target = String(error.meta?.target);
      const known = UNIQUE_MESSAGES.find(([key]) => target.includes(key));
      return known
        ? conflict(known[1], [{ field: known[2] ?? known[0], message: known[1] }])
        : conflict('Dữ liệu đã tồn tại.');
    }
    if (error.code === 'P2025') return notFound();
  }
  if (error.type === 'entity.too.large') return fileTooLarge('Dữ liệu gửi lên quá lớn.');
  if (error.status >= 400 && error.status < 500) return badRequest('Yêu cầu không hợp lệ.');
  return null;
}

export function notFoundHandler(req, res, next) {
  next(notFound('Không tìm thấy đường dẫn.'));
}

// Express chỉ nhận ra error handler khi hàm có đủ 4 tham số.
export function errorHandler(error, req, res, next) {
  const known = translate(error);
  if (!known) logger.error({ err: error, method: req.method, path: req.path }, 'unhandled error');
  if (res.headersSent) return next(error);

  const { status, code, message, details, headers } =
    known ?? new AppError(500, 'INTERNAL_ERROR', 'Hệ thống gặp lỗi. Vui lòng thử lại sau.');
  res.status(status).set(headers ?? {});
  res.json({ error: { code, message, ...(details && { details }) } });
}
