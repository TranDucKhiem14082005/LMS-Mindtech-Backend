import { parseCookie } from './session-cookie.js';
import { findActiveUser } from './sessions.repository.js';
import { unauthenticated } from '../../libraries/errors.js';
import { handle } from '../../libraries/http.js';

export const authenticate = handle(async (req, res, next) => {
  const token = parseCookie(req);
  const user = token && (await findActiveUser(token));
  if (!user) throw unauthenticated();
  req.user = user;
  next();
});
