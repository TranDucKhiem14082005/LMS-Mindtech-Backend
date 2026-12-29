import { AppError, blockWhenInUse, invalidField, notFound } from '../../libraries/errors.js';
import { contains, orderBy, pagination } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';
import { removeObject } from '../../libraries/storage.js';
import { hashPassword } from '../auth/passwords.js';
import { deleteUserSessions } from '../auth/sessions.repository.js';
import { toUser } from './users.dto.js';

const USER_ADMIN_LOCK = 730_001;

const userNotFound = () => notFound('Không tìm thấy tài khoản.');
const missingLoginName = () => invalidField('username', 'Phải có email hoặc tên đăng nhập.');

export async function findUser(id) {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) throw userNotFound();
  return user;
}

export async function listUsers(query) {
  const where = {
    role: query.role,
    status: query.status,
    ...(query.q && {
      OR: [{ fullName: contains(query.q) }, { email: contains(query.q) }, { username: contains(query.q) }],
    }),
  };
  const [users, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: orderBy(query.sort, 'fullName'), ...pagination(query) }),
    prisma.user.count({ where }),
  ]);
  return { items: users.map(toUser), total };
}

export async function createUser({ password, ...data }) {
  if (!data.email && !data.username) throw missingLoginName();
  return toUser(await prisma.user.create({ data: { ...data, passwordHash: await hashPassword(password) } }));
}

// Hai Admin khóa hoặc xóa lẫn nhau cùng lúc phải chạy tuần tự, nếu không có thể mất Admin cuối cùng.
const lockAdmins = (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(${USER_ADMIN_LOCK}::bigint)`;

const isActiveAdmin = (user) => user.role === 'admin' && user.status === 'active';

async function assertOtherActiveAdmin(tx, id, message) {
  const others = await tx.user.count({ where: { role: 'admin', status: 'active', id: { not: id } } });
  if (others === 0) throw new AppError(409, 'LAST_ADMIN', message);
}

export async function updateUser(id, data) {
  const updated = await prisma.$transaction(async (tx) => {
    await lockAdmins(tx);
    const current = await tx.user.findUnique({ where: { id } });
    if (!current) throw userNotFound();
    const next = { ...current, ...data };
    if (!next.email && !next.username) throw missingLoginName();

    if (isActiveAdmin(current) && !isActiveAdmin(next)) {
      await assertOtherActiveAdmin(tx, id, 'Không thể khóa hoặc đổi vai trò Admin đang hoạt động cuối cùng.');
    }
    const user = await tx.user.update({ where: { id }, data });
    if (next.status === 'locked' || next.role !== current.role) await deleteUserSessions(id, tx);
    return user;
  });
  return toUser(updated);
}

export async function deleteUser(admin, id) {
  if (admin.id === id) throw new AppError(409, 'SELF_DELETE', 'Bạn không thể xóa tài khoản đang đăng nhập.');
  const { avatarKey } = await blockWhenInUse(
    'Tài khoản đã có dữ liệu học tập, phân công hoặc cấp quyền nên không xóa được. Hãy khóa tài khoản.',
    () =>
      prisma.$transaction(async (tx) => {
        await lockAdmins(tx);
        const user = await tx.user.findUnique({ where: { id } });
        if (!user) throw userNotFound();
        if (isActiveAdmin(user)) {
          await assertOtherActiveAdmin(tx, id, 'Không thể xóa Admin đang hoạt động cuối cùng.');
        }
        return tx.user.delete({ where: { id } });
      }),
  );
  await removeObject(avatarKey);
}

export async function resetPassword(id, password) {
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({ where: { id }, data: { passwordHash } });
    if (!count) throw userNotFound();
    await deleteUserSessions(id, tx);
  });
}

export async function setAvatar(id, objectKey) {
  const { previousKey, user } = await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw`SELECT avatar_key FROM users WHERE id = ${id}::uuid FOR UPDATE`;
    if (!row) throw userNotFound();
    return {
      previousKey: row.avatar_key,
      user: await tx.user.update({ where: { id }, data: { avatarKey: objectKey } }),
    };
  });
  await removeObject(previousKey);
  return toUser(user);
}

export const removeAvatar = (id) => setAvatar(id, null);
