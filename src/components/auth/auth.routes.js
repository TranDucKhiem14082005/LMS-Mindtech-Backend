import { z } from 'zod';
import { createRouter, handle, parse } from '../../libraries/http.js';
import { toUser } from '../users/users.dto.js';
import { authenticate } from './auth.middleware.js';
import { login } from './auth.service.js';
import { clearCookie, parseCookie, setCookie } from './session-cookie.js';
import { deleteSession, findActiveUser } from './sessions.repository.js';

const loginBody = z.object({
  identifier: z.string().trim().toLowerCase().min(1, 'Nhập email hoặc tên đăng nhập.').max(254),
  password: z.string().min(1, 'Nhập mật khẩu.').max(1000),
});

export const authRoutes = createRouter();

authRoutes.post(
  '/auth/login',
  handle(async (req, res) => {
    const { user, token } = await login({ ...parse(loginBody, req.body), ip: req.ip });
    const previousToken = parseCookie(req);
    if (previousToken) await deleteSession(previousToken);
    setCookie(res, token);
    res.json({ data: toUser(user) });
  }),
);

authRoutes.post(
  '/auth/logout',
  authenticate,
  handle(async (req, res) => {
    await deleteSession(parseCookie(req));
    clearCookie(res);
    res.status(204).end();
  }),
);

authRoutes.get(
  '/auth/session',
  handle(async (req, res) => {
    const token = parseCookie(req);
    const user = token && (await findActiveUser(token));
    res.json({ data: user ? toUser(user) : null });
  }),
);

authRoutes.get('/me', authenticate, (req, res) => res.json({ data: toUser(req.user) }));
