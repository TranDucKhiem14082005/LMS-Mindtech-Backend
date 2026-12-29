import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { client, guest, prisma, resetDatabaseHooks } from './helpers/api.js';
import { testEnv } from './helpers/env.js';

const TEST_ENV = testEnv(Number(process.env.VITEST_POOL_ID));
resetDatabaseHooks();
const run = (script, env = {}) =>
  promisify(execFile)(process.execPath, [script], { env: { ...process.env, ...TEST_ENV, ...env } }).then(
    () => ({ code: 0 }),
    ({ code, stderr }) => ({ code, stderr }),
  );

const loginAs = async (identifier) => {
  const res = await guest.post('/auth/login', { identifier, password: TEST_ENV.SEED_PASSWORD });
  return client(res.headers['set-cookie'][0].split(';')[0]);
};
const counts = () =>
  Promise.all(
    ['user', 'course', 'lesson', 'question', 'questionOption', 'courseTeacher', 'enrollment', 'quizAttempt', 'lessonProgress'].map(
      (model) => prisma[model].count(),
    ),
  );

describe('seed', () => {
  it('từ chối Production', async () => {
    expect((await run('prisma/seed.js', { NODE_ENV: 'production' })).code).toBe(1);
    expect(await prisma.user.count()).toBe(0);
  });

  it('chạy hai lần không tạo trùng, đăng nhập được cả ba vai trò, số liệu khớp tính tay', async () => {
    expect((await run('prisma/seed.js')).code).toBe(0);
    const first = await counts();
    expect((await run('prisma/seed.js')).code).toBe(0);
    expect(await counts()).toEqual(first);
    expect(first.slice(0, 3)).toEqual([6, 3, 8]);

    const admin = (await (await loginAs('admin@mindtech.local')).get('/dashboard')).body.data;
    expect(admin).toMatchObject({ studentCount: 3, teacherCount: 2, courseCount: 3, activeCourseCount: 2, grantedCount: 3 });
    // 1 lượt hoàn thành trên 3 học sinh x 6 bài = 5,6%.
    expect(admin.courses[0]).toMatchObject({ code: 'ROB-BETA', studentCount: 3, averageCompletionPercent: 6 });
    const teacher = (await (await loginAs('giaovien')).get('/dashboard')).body.data;
    expect(teacher.courses).toMatchObject([{ code: 'ROB-BETA', totalLessons: 6, openedLessons: 2, averageBestPercent: 100 }]);
    const student = (await (await loginAs('hocsinh')).get('/dashboard')).body.data;
    expect(student.courses[0].openLessons.map((lesson) => lesson.position)).toEqual([1, 2]);
    expect(student.courses[0].lockedLessonCount).toBe(4);
    const publicCourses = (await guest.get('/public/courses?sort=name')).body.data;
    expect(publicCourses.map((course) => course.code)).toEqual(['DF6', 'ROB-BETA']);
  });
});

describe('create-admin', () => {
  it('tạo Admin từ biến môi trường, báo lỗi khi thiếu hoặc trùng', async () => {
    const env = { NODE_ENV: 'production', ADMIN_USERNAME: 'quantri', ADMIN_PASSWORD: TEST_ENV.SEED_PASSWORD };
    expect((await run('scripts/create-admin.js', { ...env, ADMIN_PASSWORD: '' })).stderr).toContain('ADMIN_PASSWORD');
    expect((await run('scripts/create-admin.js', env)).code).toBe(0);
    expect((await (await loginAs('quantri')).get('/me')).body.data.role).toBe('admin');
    expect((await run('scripts/create-admin.js', env)).code).toBe(1);
  });
});
