import { z } from 'zod';
import { createRouter, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import * as notifications from './notifications.service.js';

const listParams = listQuery({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});

export const notificationsRoutes = createRouter();

notificationsRoutes.get(
  '/notifications',
  handle(async (req, res) => {
    const query = parse(listParams, req.query);
    sendPage(res, query, await notifications.listNotifications(req.user, query));
  }),
);

notificationsRoutes.get(
  '/notifications/unread-count',
  handle(async (req, res) => {
    res.json({ data: { count: await notifications.countUnread(req.user) } });
  }),
);

notificationsRoutes.post(
  '/notifications/read-all',
  handle(async (req, res) => {
    await notifications.markAllRead(req.user);
    res.status(204).end();
  }),
);

notificationsRoutes.post(
  '/notifications/:id/read',
  handle(async (req, res) => {
    res.json({ data: await notifications.markRead(req.user, req.params.id) });
  }),
);

notificationsRoutes.delete(
  '/notifications/read',
  handle(async (req, res) => {
    await notifications.deleteReadNotifications(req.user);
    res.status(204).end();
  }),
);

notificationsRoutes.delete(
  '/notifications/:id',
  handle(async (req, res) => {
    await notifications.deleteNotification(req.user, req.params.id);
    res.status(204).end();
  }),
);
