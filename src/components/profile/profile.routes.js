import { z } from 'zod';
import { createRouter, handle, parse } from '../../libraries/http.js';
import { passwordSchema } from '../auth/passwords.js';
import { parseCookie } from '../auth/session-cookie.js';
import { deleteOtherSessions } from '../auth/sessions.repository.js';
import { receiveFile } from '../files/uploads.js';
import { profileFields } from '../users/users.routes.js';
import { toSelf, toSettings } from '../users/users.dto.js';
import { removeAvatar, setAvatar, updateUser } from '../users/users.service.js';
import { changePassword, updateSettings } from './profile.service.js';

const profileBody = z
  .object({ fullName: profileFields.fullName, email: profileFields.email, phone: profileFields.phone })
  .partial();
const passwordBody = z.object({
  currentPassword: z.string().min(1, 'Nhập mật khẩu hiện tại.').max(1000),
  newPassword: passwordSchema,
});
const settingsBody = z
  .object({
    theme: z.enum(['system', 'light', 'dark']),
    textSize: z.enum(['normal', 'large', 'extra_large']),
    reduceMotion: z.boolean(),
    mutedNotifications: z
      .array(z.enum(['course_granted', 'lesson_opened', 'lesson_completed', 'content_added', 'essay_graded']))
      .max(4),
  })
  .partial();

export const profileRoutes = createRouter();

profileRoutes.get('/me', (req, res) => res.json({ data: toSelf(req.user) }));

profileRoutes.patch(
  '/me',
  handle(async (req, res) => {
    const user = await updateUser(req.user.id, parse(profileBody, req.body));
    res.json({ data: { ...user, settings: toSettings(req.user.settings) } });
  }),
);

profileRoutes.put(
  '/me/avatar',
  handle(async (req, res) => {
    const user = await receiveFile(req, { folder: 'avatars', types: ['image'] }, (file) =>
      setAvatar(req.user.id, file.key),
    );
    res.json({ data: user });
  }),
);

profileRoutes.delete(
  '/me/avatar',
  handle(async (req, res) => {
    await removeAvatar(req.user.id);
    res.status(204).end();
  }),
);

profileRoutes.post(
  '/me/change-password',
  handle(async (req, res) => {
    await changePassword(req.user, parse(passwordBody, req.body), parseCookie(req));
    res.status(204).end();
  }),
);

profileRoutes.post(
  '/me/logout-others',
  handle(async (req, res) => {
    const { count } = await deleteOtherSessions(req.user.id, parseCookie(req));
    res.json({ data: { count } });
  }),
);

profileRoutes.patch(
  '/me/settings',
  handle(async (req, res) => {
    res.json({ data: await updateSettings(req.user, parse(settingsBody, req.body)) });
  }),
);
