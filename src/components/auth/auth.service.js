import { createHash } from 'node:crypto';
import { AppError } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { reserve } from '../../libraries/rate-limiter.js';
import { createUser } from '../users/users.service.js';
import { clearAttempts, reserveAttempt } from './login-limiter.js';
import { verifyPassword } from './passwords.js';
import { createSession } from './sessions.repository.js';

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Tài khoản hoặc mật khẩu không chính xác.');

function assertActive(status) {
  if (status === 'pending') {
    throw new AppError(403, 'ACCOUNT_PENDING', 'Tài khoản đang chờ trung tâm duyệt. Vui lòng quay lại sau.');
  }
  if (status !== 'active') {
    throw new AppError(403, 'ACCOUNT_LOCKED', 'Tài khoản đã bị khóa. Vui lòng liên hệ trung tâm.');
  }
}

export async function register(data, ip) {
  await reserve(`lms:v1:rate_limit:register:${createHash('sha256').update(ip).digest('hex')}`, {
    max: 5,
    windowSeconds: 600,
    message: (minutes) => `Bạn đã đăng ký nhiều lần liên tiếp. Hãy thử lại sau ${minutes} phút.`,
  });
  await createUser({ ...data, role: 'student', status: 'pending' });
}

export async function login({ identifier, password, ip }) {
  const user = await prisma.user.findFirst({
    where: identifier.includes('@') ? { email: identifier } : { username: identifier },
  });
  const account = user?.id ?? identifier;
  await reserveAttempt(account, ip);

  if (!(await verifyPassword(password, user?.passwordHash))) throw invalidCredentials();
  assertActive(user.status);

  // Khóa dòng user: nếu Admin vừa khóa tài khoản hoặc đổi mật khẩu thì không được tạo phiên mới.
  const token = await prisma.$transaction(async (tx) => {
    const [current] = await tx.$queryRaw`
      SELECT status::text, password_hash FROM users WHERE id = ${user.id}::uuid FOR SHARE`;
    if (current?.password_hash !== user.passwordHash) throw invalidCredentials();
    assertActive(current.status);
    return createSession(user.id, tx);
  });
  await clearAttempts(account, ip);
  return { user, token };
}
