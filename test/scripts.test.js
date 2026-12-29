import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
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
    [
      'user', 'course', 'lesson', 'question', 'questionOption', 'courseTeacher', 'enrollment', 'quizAttempt', 'lessonProgress',
      'program', 'courseClass', 'classTeacher', 'classLesson',
    ].map((model) => prisma[model].count()),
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
    expect(teacher.classes).toMatchObject([
      { name: 'Lớp 1', course: { code: 'ROB-BETA' }, lessonCount: 6, openedLessonCount: 2, studentCount: 3, averageBestPercent: 100 },
    ]);
    const student = (await (await loginAs('hocsinh')).get('/dashboard')).body.data;
    expect(student.courses[0].openLessons.map((lesson) => lesson.position)).toEqual([1, 2]);
    expect(student.courses[0].lockedLessonCount).toBe(4);
    const publicCourses = (await guest.get('/public/courses?sort=name')).body.data;
    expect(publicCourses.map((course) => course.code)).toEqual(['DF6', 'ROB-BETA']);
  });
});

describe('import-catalog', () => {
  const importCatalog = async () => expect((await run('scripts/import-catalog.js')).code).toBe(0);
  const snapshot = async () => ({
    programs: await prisma.program.findMany({ orderBy: { id: 'asc' } }),
    courses: await prisma.course.findMany({ orderBy: { id: 'asc' } }),
  });

  it('chạy hai lần không đổi kết quả, không ghi đè khóa Admin đã phân loại', async () => {
    const { programs, courses } = JSON.parse(await readFile(new URL('../data/course-catalog.json', import.meta.url), 'utf8'));
    const [classified, plain] = courses.filter((item) => item.code !== 'DF6');
    const own = await prisma.program.create({ data: { name: 'Chương trình riêng', description: 'Của Admin', position: 50 } });
    const kept = await prisma.course.create({
      data: { code: classified.code.toLowerCase(), name: 'Tên Admin đặt', programId: own.id, position: 7, gradeFrom: 11, gradeTo: 12 },
    });
    const filled = await prisma.course.create({ data: { code: plain.code, name: 'Khóa cũ', description: 'Mô tả cũ', programId: own.id } });

    await importCatalog();
    expect(await prisma.course.findUnique({ where: { id: kept.id } })).toEqual(kept);
    expect(await prisma.course.findUnique({ where: { id: filled.id } })).toMatchObject({
      name: 'Khóa cũ', description: 'Mô tả cũ', status: 'draft', isPublic: false, programId: own.id,
      level: plain.level ?? null, gradeFrom: plain.gradeFrom ?? null, gradeTo: plain.gradeTo ?? null,
    });
    const first = await snapshot();
    for (const { name } of programs) expect(first.programs.filter((item) => item.name === name)).toHaveLength(1);
    const byCode = new Map(first.courses.map((item) => [item.code.toUpperCase(), item]));
    const [next] = courses.filter((item) => item.previous && ![classified.code, plain.code].includes(item.code));
    expect(byCode.get(next.code.toUpperCase()).previousId).toBe(byCode.get(next.previous.toUpperCase()).id);

    await importCatalog();
    expect(await snapshot()).toEqual(first);

    const [a, b] = first.courses.filter((item) => item.programId === first.programs.find(({ name }) => name === programs[0].name).id);
    await prisma.course.update({ where: { id: a.id }, data: { position: 900 } });
    await prisma.course.update({ where: { id: b.id }, data: { programId: null } });
    const edited = await snapshot();
    await importCatalog();
    expect(await snapshot()).toEqual(edited);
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
