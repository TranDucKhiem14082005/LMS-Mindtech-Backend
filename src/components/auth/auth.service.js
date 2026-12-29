import { AppError } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { clearAttempts, reserveAttempt } from './login-limiter.js';
import { verifyPassword } from './passwords.js';
import { createSession } from './sessions.repository.js';

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Tài khoản hoặc mật khẩu không chính xác.');
const accountLocked = () =>
  new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khóa. Vui lòng liên hệ trung tâm.');

export async function login({ identifier, password, ip }) {
  const user = await prisma.user.findFirst({
    where: identifier.includes('@') ? { email: identifier } : { username: identifier },
  });
  const account = user?.id ?? identifier;
  await reserveAttempt(account, ip);

  if (!(await verifyPassword(password, user?.passwordHash))) throw invalidCredentials();
  if (user.status === 'locked') throw accountLocked();

  // Khóa dòng user: nếu Admin vừa khóa tài khoản hoặc đổi mật khẩu thì không được tạo phiên mới.
  const token = await prisma.$transaction(async (tx) => {
    const [current] = await tx.$queryRaw`
      SELECT status::text, password_hash FROM users WHERE id = ${user.id}::uuid FOR SHARE`;
    if (current?.password_hash !== user.passwordHash) throw invalidCredentials();
    if (current.status !== 'active') throw accountLocked();
    return createSession(user.id, tx);
  });
  await clearAttempts(account, ip);
  return { user, token };
}
