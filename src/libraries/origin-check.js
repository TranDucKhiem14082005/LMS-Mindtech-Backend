import { config } from '../config/index.js';
import { AppError } from './errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function checkOrigin(req, res, next) {
  if (SAFE_METHODS.has(req.method) || config.appOrigins.includes(req.get('origin'))) return next();
  next(new AppError(403, 'INVALID_ORIGIN', 'Yêu cầu đến từ địa chỉ không được phép.'));
}
