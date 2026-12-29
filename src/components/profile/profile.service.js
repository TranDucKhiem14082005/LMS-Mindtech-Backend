import { invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { reserve } from '../../libraries/rate-limiter.js';
import { redis } from '../../libraries/redis.js';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { deleteOtherSessions } from '../auth/sessions.repository.js';
import { toSettings } from '../users/users.dto.js';

const wrongPassword = () => invalidField('currentPassword', 'Mật khẩu hiện tại không đúng.');

export async function changePassword(user, { currentPassword, newPassword }, token) {
  const limitKey = `lms:v1:rate_limit:change_password:${user.id}`;
  await reserve(limitKey, {
    max: 5,
    windowSeconds: 900,
    message: (minutes) => `Bạn đã nhập sai mật khẩu quá nhiều lần. Hãy thử lại sau ${minutes} phút.`,
  });
  if (!(await verifyPassword(currentPassword, user.passwordHash))) throw wrongPassword();
  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash },
      data: { passwordHash },
    });
    if (!count) throw wrongPassword();
    await deleteOtherSessions(user.id, token, tx);
  });
  await redis.del(limitKey).catch(() => {});
}

export async function updateSettings(user, changes) {
  const rows = await prisma.$queryRaw`
    UPDATE users SET settings = settings || ${JSON.stringify(changes)}::jsonb
    WHERE id = ${user.id}::uuid RETURNING settings`;
  if (!rows.length) throw notFound('Không tìm thấy tài khoản.');
  return toSettings(rows[0].settings);
}
