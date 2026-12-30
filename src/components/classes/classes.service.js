import { classScope, getAccessibleClass, getAccessibleCourse, getAccessibleLesson } from '../../libraries/access-policy.js';
import { AppError, blockWhenInUse, forbidden, inUse, invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { recordAudit } from '../audit-logs/audit-logs.repository.js';
import { assignInTransaction, findActiveTeacher } from '../course-teachers/course-teachers.service.js';
import { lockLessonForChange } from '../lessons/completion.repository.js';
import { getLessonItem } from '../lessons/lessons.service.js';
import { notifyLessonOpened } from '../notifications/notifications.repository.js';
import { roundOrNull, toPercent } from '../progress/progress-summary.js';
import { openSlots, toSlot } from '../schedules/weekly-slots.js';
import { toPerson } from '../users/users.dto.js';
import { getClassStats } from './classes.repository.js';
import { byStatus } from './class-order.js';

const include = {
  course: { select: { id: true, code: true, name: true, status: true } },
  teachers: {
    where: { teacher: { role: 'teacher' } },
    include: { teacher: true },
    orderBy: [{ teacher: { fullName: 'asc' } }, { id: 'asc' }],
  },
  scheduleSlots: openSlots,
};

const toDate = (value) => value?.toISOString().slice(0, 10) ?? null;

async function toClasses(classes) {
  const statsOf = await getClassStats(classes.map(({ id }) => id));
  return classes.map((item) => {
    const { completedCount, averageBest, ...stats } = statsOf(item.id);
    return {
      id: item.id,
      name: item.name,
      status: item.status,
      startDate: toDate(item.startDate),
      endDate: toDate(item.endDate),
      note: item.note,
      course: item.course,
      teachers: item.teachers.map(({ teacher }) => toPerson(teacher)),
      weeklySlots: item.scheduleSlots.map(toSlot),
      ...stats,
      averageCompletionPercent: toPercent(completedCount, stats.studentCount * stats.lessonCount),
      averageBestPercent: roundOrNull(averageBest),
      createdAt: item.createdAt,
    };
  });
}

export async function findClasses(user, where) {
  const classes = await prisma.courseClass.findMany({
    where: { AND: [where, classScope(user)] },
    include,
    orderBy: [{ startDate: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }, { id: 'asc' }],
  });
  return toClasses(classes.toSorted(byStatus));
}

export async function listClasses(user, courseId) {
  await getAccessibleCourse(user, courseId);
  return findClasses(user, { courseId });
}

const loadClass = async (id) => (await toClasses([await prisma.courseClass.findUniqueOrThrow({ where: { id }, include })]))[0];

export async function getClass(user, id) {
  await getAccessibleClass(user, id);
  return loadClass(id);
}

function assertDates({ startDate, endDate }) {
  if (startDate && endDate && endDate < startDate) {
    throw invalidField('endDate', 'Ngày kết thúc phải sau hoặc trùng ngày khai giảng.');
  }
}

async function setTeachers(tx, admin, { id: classId, courseId }, teacherIds) {
  const wanted = new Set(teacherIds);
  const current = await tx.classTeacher.findMany({ where: { classId }, include: { teacher: true } });
  const kept = new Set(current.map(({ teacherId }) => teacherId));
  const audit = (action, targetUserId) => recordAudit(tx, { action, actorId: admin.id, courseId, classId, targetUserId });

  for (const { teacherId, teacher } of current) {
    if (wanted.has(teacherId) || teacher.role !== 'teacher') continue;
    await tx.classTeacher.delete({ where: { classId_teacherId: { classId, teacherId } } });
    await audit('class_teacher_removed', teacherId);
  }
  // Theo cùng thứ tự để hai lớp nhận chung giáo viên cùng lúc không chờ lẫn nhau.
  for (const teacherId of [...wanted].sort()) {
    if (kept.has(teacherId)) continue;
    await findActiveTeacher(teacherId, 'teacherIds', tx);
    await assignInTransaction(tx, admin, courseId, teacherId);
    await tx.classTeacher.create({ data: { classId, teacherId } });
    await audit('class_teacher_assigned', teacherId);
  }
}

export async function createClass(admin, courseId, { teacherIds = [], ...data }) {
  await getAccessibleCourse(admin, courseId);
  assertDates(data);
  const { id } = await prisma.$transaction(async (tx) => {
    const created = await tx.courseClass.create({ data: { ...data, courseId } });
    await setTeachers(tx, admin, created, teacherIds);
    return created;
  });
  return loadClass(id);
}

const lockClass = async (tx, id) => {
  const rows = await tx.$queryRaw`SELECT id FROM classes WHERE id = ${id}::uuid FOR UPDATE`;
  if (!rows.length) throw notFound('Không tìm thấy lớp học.');
};

export async function updateClass(admin, id, { teacherIds, ...data }) {
  await prisma.$transaction(async (tx) => {
    await lockClass(tx, id);
    const current = await tx.courseClass.findUnique({ where: { id } });
    assertDates({ ...current, ...data });
    await tx.courseClass.update({ where: { id }, data });
    if (teacherIds) await setTeachers(tx, admin, current, teacherIds);
  });
  return loadClass(id);
}

export async function deleteClass(id) {
  const message = 'Lớp đã có học sinh hoặc đã mở bài nên không xóa được. Hãy chuyển lớp sang đã kết thúc.';
  await blockWhenInUse(message, () =>
    prisma.$transaction(async (tx) => {
      await lockClass(tx, id);
      if (await tx.classLesson.count({ where: { classId: id } })) throw inUse(message);
      await tx.courseClass.delete({ where: { id } });
    }),
  );
}

async function getClassAndLesson(user, classId, lessonId) {
  const courseClass = await getAccessibleClass(user, classId);
  const lesson = await getAccessibleLesson(user, lessonId);
  if (lesson.courseId !== courseClass.courseId) throw notFound('Bài học không thuộc khóa học của lớp này.');
  return courseClass;
}

export async function openLesson(user, classId, lessonId) {
  const { courseId, status } = await getClassAndLesson(user, classId, lessonId);
  if (status !== 'active') throw new AppError(409, 'CLASS_NOT_ACTIVE', 'Chỉ mở bài được cho lớp đang học.');
  await prisma.$transaction(async (tx) => {
    const count = await tx.$executeRaw`
      INSERT INTO class_lessons (class_id, lesson_id, opened_at, opened_by)
      SELECT k.id, l.id, ${new Date()}, t.teacher_id
      FROM classes k
      JOIN class_teachers t ON t.class_id = k.id AND t.teacher_id = ${user.id}::uuid
      JOIN lessons l ON l.course_id = k.course_id AND l.id = ${lessonId}::uuid AND l.is_active
      WHERE k.id = ${classId}::uuid AND k.status = 'active'
      ON CONFLICT (class_id, lesson_id) DO NOTHING`;
    if (!count) return;
    await notifyLessonOpened(tx, { courseId, lessonId, classId });
    await recordAudit(tx, { action: 'lesson_opened', actorId: user.id, courseId, lessonId, classId });
  });
  const lesson = await getLessonItem(user, lessonId, classId);
  if (!lesson.isOpen) throw forbidden();
  return lesson;
}

// Khóa dòng lessons để chờ các lượt nộp bài đang chạy; lượt nộp đến sau sẽ thấy bài đã khóa.
export async function closeLesson(admin, classId, lessonId) {
  const { courseId } = await getClassAndLesson(admin, classId, lessonId);
  await prisma.$transaction(async (tx) => {
    await lockLessonForChange(tx, lessonId);
    const { count } = await tx.classLesson.deleteMany({ where: { classId, lessonId } });
    if (count) await recordAudit(tx, { action: 'lesson_closed', actorId: admin.id, courseId, lessonId, classId });
  });
  return getLessonItem(admin, lessonId, classId);
}
