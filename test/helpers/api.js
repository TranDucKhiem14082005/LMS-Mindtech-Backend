import request from 'supertest';
import { afterAll, beforeAll } from 'vitest';
import { createApp } from '../../src/app.js';
import { hashPassword } from '../../src/components/auth/passwords.js';
import { createSession } from '../../src/components/auth/sessions.repository.js';
import { prisma } from '../../src/libraries/prisma.js';
import { redis } from '../../src/libraries/redis.js';

export { prisma, redis };
export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'mat-khau-test';
export const MISSING_ID = '00000000-0000-4000-8000-000000000000';

export const server = createApp().listen(0, '127.0.0.1');
const passwordHash = await hashPassword(PASSWORD);
let sequence = 0;
export const unique = (prefix) => `${prefix}${(sequence += 1)}-${Date.now().toString(36)}`;

export function resetDatabaseHooks() {
  beforeAll(async () => {
    await prisma.$executeRawUnsafe('TRUNCATE users, courses CASCADE');
    if (redis.status !== 'ready') await new Promise((resolve) => redis.once('ready', resolve));
    await redis.flushdb();
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
    redis.disconnect();
  });
}

export function client(cookie) {
  const send = (method) => (path, body) => {
    const call = request(server)[method](path.startsWith('/health') ? path : `/api/v1${path}`).set('Origin', ORIGIN);
    if (cookie) call.set('Cookie', cookie);
    return body === undefined ? call : call.send(body);
  };
  return Object.fromEntries(['get', 'head', 'post', 'put', 'patch', 'delete'].map((name) => [name, send(name)]));
}

export const guest = client();

export async function createUser(role, data = {}) {
  const user = await prisma.user.create({
    data: { fullName: `Người dùng ${role}`, username: unique(role), role, passwordHash, ...data },
  });
  const cookie = `__Host-sid=${await createSession(user.id)}`;
  return { ...user, cookie, api: client(cookie) };
}

export const createCourse = (data = {}) =>
  prisma.course.create({ data: { code: unique('C-'), name: 'Khóa học', status: 'active', ...data } });

export const createLesson = (course, position = 1, data = {}) =>
  prisma.lesson.create({
    data: { courseId: course.id, title: `Bài ${position}`, position, content: `Nội dung ${position}`, ...data },
  });

export const opened = { openedAt: new Date('2026-01-01T00:00:00Z') };

export const createQuestion = (lesson, position = 1, data = {}) =>
  prisma.question.create({
    data: {
      lessonId: lesson.id,
      type: 'single_choice',
      prompt: `Câu ${position}`,
      points: 1,
      position,
      options: {
        create: [
          { content: 'Đáp án đúng', isCorrect: true, position: 1 },
          { content: 'Đáp án sai', isCorrect: false, position: 2 },
        ],
      },
      ...data,
    },
    include: { options: { orderBy: { position: 'asc' } } },
  });

export const assign = (course, teacher) =>
  prisma.courseTeacher.create({ data: { courseId: course.id, teacherId: teacher.id } });

export const enroll = (course, student, status = 'granted') =>
  prisma.enrollment.create({
    data: { courseId: course.id, studentId: student.id, status, grantedAt: status === 'granted' ? new Date() : null },
  });

export const answersFor = (questions, correctCount = questions.length) => ({
  answers: questions.map((question, index) => ({
    questionId: question.id,
    optionId: question.options.find((option) => option.isCorrect === index < correctCount).id,
  })),
});

export const progressOf = (lesson, user) =>
  prisma.lessonProgress.findUnique({ where: { lessonId_userId: { lessonId: lesson.id, userId: user.id } } });
