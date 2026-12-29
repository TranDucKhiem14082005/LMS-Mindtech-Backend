export const toUser = (user) => ({
  id: user.id,
  fullName: user.fullName,
  email: user.email,
  username: user.username,
  role: user.role,
  status: user.status,
  phone: user.phone,
  hasAvatar: Boolean(user.avatarKey),
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const DEFAULT_SETTINGS = { theme: 'light', textSize: 'normal', reduceMotion: false, mutedNotifications: [] };

export const toSettings = (settings) => ({ ...DEFAULT_SETTINGS, ...settings });
export const toSelf = (user) => ({ ...toUser(user), settings: toSettings(user.settings) });

export const toPerson = ({ id, fullName, email, username }) => ({ id, fullName, email, username });
