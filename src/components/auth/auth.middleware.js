import { parseCookie } from './session-cookie.js';
import { findActiveUser } from './sessions.repository.js';
import { unauthenticated } from '../../libraries/errors.js';
import { handle } from '../../libraries/http.js';

// App tự hỏi số thông báo theo chu kỳ; nếu tính là hoạt động thì phiên không bao giờ tự hết hạn.
const isPolling = (req) => req.method === 'GET' && req.path === '/notifications/unread-count';

export const authenticate = handle(async (req, res, next) => {
  const token = parseCookie(req);
  const user = token && (await findActiveUser(token, { touch: !isPolling(req) }));
  if (!user) throw unauthenticated();
  req.user = user;
  next();
});
