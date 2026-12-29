import { createHash, randomBytes } from 'node:crypto';
import { config } from '../../config/index.js';
import { prisma } from '../../libraries/prisma.js';

const TOUCH_INTERVAL_MS = Math.min(60_000, config.session.idleMs / 2);

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export async function createSession(userId, db = prisma) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  await db.session.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      lastSeenAt: new Date(now),
      expiresAt: new Date(now + config.session.maxMs),
    },
  });
  return token;
}

export async function findActiveUser(token, { touch = true } = {}) {
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session) return null;

  const now = Date.now();
  const idleMs = now - session.lastSeenAt.getTime();
  if (session.expiresAt.getTime() <= now || idleMs >= config.session.idleMs || session.user.status !== 'active') {
    await prisma.session.deleteMany({ where: { id: session.id } });
    return null;
  }
  if (touch && idleMs >= TOUCH_INTERVAL_MS) {
    await prisma.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } });
  }
  return session.user;
}

export const deleteSession = (token) => prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });

export const deleteUserSessions = (userId, db = prisma) => db.session.deleteMany({ where: { userId } });

export const deleteOtherSessions = (userId, token, db = prisma) =>
  db.session.deleteMany({ where: { userId, tokenHash: { not: hashToken(token) } } });

export const deleteExpiredSessions = () =>
  prisma.session.deleteMany({
    where: {
      OR: [
        { expiresAt: { lte: new Date() } },
        { lastSeenAt: { lte: new Date(Date.now() - config.session.idleMs) } },
      ],
    },
  });
