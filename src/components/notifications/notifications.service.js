import { notFound } from '../../libraries/errors.js';
import { pagination } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';

const include = {
  course: { select: { id: true, name: true } },
  lesson: { select: { id: true, title: true } },
  actor: { select: { id: true, fullName: true } },
};

const toNotification = ({ id, type, course, lesson, actor, readAt, createdAt }) => ({
  id, type, course, lesson, actor, readAt, createdAt,
});

export async function listNotifications(user, query) {
  const where = { userId: user.id, ...(query.unread && { readAt: null }) };
  const [items, total] = await Promise.all([
    prisma.notification.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      ...pagination(query),
    }),
    prisma.notification.count({ where }),
  ]);
  return { items: items.map(toNotification), total };
}

export const countUnread = (user) => prisma.notification.count({ where: { userId: user.id, readAt: null } });

export async function markRead(user, id) {
  const where = { id, userId: user.id };
  await prisma.notification.updateMany({ where: { ...where, readAt: null }, data: { readAt: new Date() } });
  const notification = await prisma.notification.findFirst({ where, include });
  if (!notification) throw notFound('Không tìm thấy thông báo.');
  return toNotification(notification);
}

export const markAllRead = (user) =>
  prisma.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });

export async function deleteNotification(user, id) {
  const { count } = await prisma.notification.deleteMany({ where: { id, userId: user.id } });
  if (!count) throw notFound('Không tìm thấy thông báo.');
}

export const deleteReadNotifications = (user) =>
  prisma.notification.deleteMany({ where: { userId: user.id, readAt: { not: null } } });
