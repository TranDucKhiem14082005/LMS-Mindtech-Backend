import pino from 'pino';
import { config } from '../config/index.js';

export const logger = pino({ level: config.logLevel });

export function requestLogger(req, res, next) {
  const startedAt = process.hrtime.bigint();
  const path = req.path;
  res.on('close', () => {
    logger.info(
      {
        method: req.method,
        path,
        status: res.statusCode,
        durationMs: Number((process.hrtime.bigint() - startedAt) / 1_000_000n),
        userId: req.user?.id,
        ip: req.ip,
        aborted: !res.writableFinished || undefined,
      },
      'request',
    );
  });
  next();
}
