import { readFile } from 'node:fs/promises';
import { config } from '../src/config/index.js';
import { lockLessonObjects } from '../src/components/files/lesson-objects.repository.js';
import { prisma } from '../src/libraries/prisma.js';
import { closeStorage, removeObject } from '../src/libraries/storage.js';

// Xóa đúng dữ liệu do `npm run demo-data` tạo. Không có --yes thì chỉ liệt kê.
const source = JSON.parse(await readFile(new URL('../data/demo-data.json', import.meta.url), 'utf8'));
const idsOf = (rows) => rows.map(({ id }) => id);

async function findDemo(db) {
  const accounts = await db.user.findMany({
    where: { username: { startsWith: 'demo.' }, role: { not: 'admin' } },
    select: { id: true, username: true, avatarKey: true },
  });
  const users = accounts.filter(({ username }) => /^demo\.(gv|hs|tk)\d{3}$/.test(username));
  const courses = await db.course.findMany({
    where: { code: { in: source.courses.map(({ key }) => `DEMO-${key}`) } },
    select: { id: true, code: true, thumbnailKey: true },
  });
  const [userIds, courseIds] = [idsOf(users), idsOf(courses)];
  // Lớp ở khóa thật đã có học sinh thật thì giữ lại.
  const classes = await db.courseClass.findMany({
    where: { note: source.note, courseId: { notIn: courseIds }, enrollments: { none: { studentId: { notIn: userIds } } } },
    select: { id: true },
  });
  return { users, courses, userIds, courseIds, classIds: idsOf(classes) };
}

const consultations = { phone: { startsWith: '0900000' } };

async function remove(tx) {
  const { users, courses, userIds, courseIds, classIds } = await findDemo(tx);
  const byUser = { in: userIds };
  const inCourse = { courseId: { in: courseIds } };
  const objects = await lockLessonObjects(tx, inCourse);
  const learning = { OR: [{ userId: byUser }, { lesson: inCourse }] };
  const enrollments = { OR: [{ studentId: byUser }, inCourse] };

  await tx.auditLog.deleteMany({
    where: { OR: [inCourse, { classId: { in: classIds } }, { actorId: byUser }, { targetUserId: byUser }] },
  });
  await tx.quizAttempt.deleteMany({ where: learning });
  await tx.lessonProgress.deleteMany({ where: learning });
  await tx.enrollment.deleteMany({ where: enrollments });
  await tx.classLesson.updateMany({ where: { openedById: byUser }, data: { openedById: null } });
  await tx.classTeacher.deleteMany({ where: { teacherId: byUser } });
  await tx.courseTeacher.deleteMany({ where: { OR: [{ teacherId: byUser }, inCourse] } });
  await tx.courseClass.deleteMany({ where: { OR: [{ id: { in: classIds } }, inCourse] } });
  await tx.lesson.deleteMany({ where: inCourse });
  await tx.course.deleteMany({ where: { id: { in: courseIds } } });
  await tx.program.deleteMany({ where: { name: source.note, courses: { none: {} } } });
  await tx.consultationRequest.deleteMany({ where: consultations });
  await tx.user.deleteMany({ where: { id: byUser } });
  return [...objects, ...users.map(({ avatarKey }) => avatarKey), ...courses.map(({ thumbnailKey }) => thumbnailKey)].filter(Boolean);
}

async function main() {
  const { hostname } = new URL(process.env.DATABASE_URL);
  if (config.env === 'production' || !['localhost', '127.0.0.1'].includes(hostname)) {
    throw new Error('Chỉ xóa dữ liệu thử trên máy phát triển.');
  }
  const { users, courses, classIds } = await findDemo(prisma);
  const requests = await prisma.consultationRequest.count({ where: consultations });
  console.log(`Tài khoản demo.*: ${users.length}`);
  console.log(`Khóa DEMO-*: ${courses.length} (kèm bài học, lớp, đăng ký, kết quả học)`);
  console.log(`Lớp thử ở khóa thật: ${classIds.length}`);
  console.log(`Đơn học thử có số 0900000...: ${requests}`);
  if (!process.argv.includes('--yes')) {
    console.log('Chưa xóa gì. Để xóa: npm run demo-data:clean -- --yes');
    return;
  }
  const keys = await prisma.$transaction(remove, { timeout: 120_000 });
  for (const key of keys) await removeObject(key);
  console.log(`Đã xóa dữ liệu thử và ${keys.length} tệp.`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
  closeStorage();
}
