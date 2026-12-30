import { classScope, getAccessibleClass } from '../../libraries/access-policy.js';
import { AppError, invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { addDays, dayInVietnam, listSessions, overlaps, toDate, toDay, weekdayOf } from './session-dates.js';

const SLOT_ORDER = [{ weekday: 'asc' }, { startTime: 'asc' }];

const withSchedule = { scheduleSlots: true, sessionChanges: true };

const toSlot = ({ weekday, startTime, endTime }) => ({ weekday, startTime, endTime });

const slotKey = ({ weekday, startTime, endTime }) => `${weekday} ${startTime} ${endTime}`;

// Khóa dòng lớp để hai lần sửa lịch cùng lúc không tạo buổi trùng giờ.
async function lockOpenClass(tx, id) {
  const rows = await tx.$queryRaw`SELECT id FROM classes WHERE id = ${id}::uuid FOR UPDATE`;
  if (!rows.length) throw notFound('Không tìm thấy lớp học.');
  const courseClass = await tx.courseClass.findUnique({ where: { id }, include: withSchedule });
  if (courseClass.status === 'finished') {
    throw new AppError(409, 'CLASS_FINISHED', 'Lớp đã kết thúc nên không đổi được lịch.');
  }
  return courseClass;
}

export async function listCalendar(user, { from, to, classId }) {
  if (classId) await getAccessibleClass(user, classId);
  const classes = await prisma.courseClass.findMany({
    where: {
      AND: [classScope(user), classId ? { id: classId } : {}, user.role === 'student' ? { course: { status: 'active' } } : {}],
    },
    include: {
      scheduleSlots: true,
      sessionChanges: true,
      course: { select: { id: true, name: true } },
      teachers: {
        where: { teacher: { role: 'teacher' } },
        select: { teacher: { select: { fullName: true } } },
        orderBy: [{ teacher: { fullName: 'asc' } }, { id: 'asc' }],
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return classes
    .flatMap((item) =>
      listSessions(item, from, to).map((session) => ({
        id: session.changeId ?? `${item.id}:${session.date}:${session.startTime}`,
        ...session,
        class: { id: item.id, name: item.name },
        course: item.course,
        teachers: item.teachers.map(({ teacher }) => teacher.fullName),
      })),
    )
    .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
}

export async function getSchedule(admin, classId) {
  await getAccessibleClass(admin, classId);
  const slots = await prisma.classScheduleSlot.findMany({ where: { classId, toDate: null }, orderBy: SLOT_ORDER });
  return { slots: slots.map(toSlot) };
}

function assertSlots(slots) {
  slots.forEach((slot, index) => {
    if (slots.some((other, position) => position < index && other.weekday === slot.weekday && overlaps(slot, other))) {
      throw invalidField(`slots.${index}.startTime`, 'Giờ học bị trùng với giờ khác trong cùng ngày.');
    }
  });
}

// Giờ bị bỏ được khép lại từ hôm qua, giờ mới tính từ hôm nay, nên các buổi đã qua không đổi.
// Lịch vừa đặt trong hôm nay thì thay hẳn, coi như sửa chỗ nhập nhầm.
export async function saveSchedule(admin, classId, slots) {
  assertSlots(slots);
  await prisma.$transaction(async (tx) => {
    const { startDate, scheduleSlots, sessionChanges } = await lockOpenClass(tx, classId);
    if (slots.length && !startDate) throw invalidField('slots', 'Lớp chưa có ngày khai giảng. Hãy sửa lớp và nhập ngày khai giảng trước.');

    const today = dayInVietnam();
    const isNew = scheduleSlots.every(({ createdAt }) => dayInVietnam(createdAt) === today);
    const wanted = new Set(slots.map(slotKey));
    const current = scheduleSlots.filter(({ toDate: end }) => !end);
    const kept = new Set(current.map(slotKey));
    const removed = current.filter((slot) => !wanted.has(slotKey(slot)));

    for (const slot of removed) {
      const begin = toDay(slot.fromDate ?? startDate);
      if (isNew || !begin || begin >= today) await tx.classScheduleSlot.delete({ where: { id: slot.id } });
      else await tx.classScheduleSlot.update({ where: { id: slot.id }, data: { toDate: toDate(addDays(today, -1)) } });
    }
    const orphans = sessionChanges.filter(({ originalDate, originalStartTime }) => {
      const day = toDay(originalDate);
      return day && (isNew || day >= today) && removed.some((slot) => slot.startTime === originalStartTime && slot.weekday === weekdayOf(day));
    });
    await tx.classSessionChange.deleteMany({ where: { id: { in: orphans.map(({ id }) => id) } } });
    await tx.classScheduleSlot.createMany({
      data: slots
        .filter((slot) => !kept.has(slotKey(slot)))
        .map((slot) => ({ ...slot, classId, fromDate: isNew ? null : toDate(today) })),
    });
  });
  return getSchedule(admin, classId);
}

function assertFree(courseClass, session, ignoredId) {
  const day = toDay(session.date);
  const others = listSessions(courseClass, day, day).filter(({ status, changeId }) => status !== 'cancelled' && (!changeId || changeId !== ignoredId));
  if (others.some((other) => overlaps(session, other))) {
    throw invalidField('startTime', 'Lớp đã có buổi khác trùng giờ trong ngày này.');
  }
}

const findChange = (courseClass, id) => {
  const change = courseClass.sessionChanges.find((item) => item.id === id);
  if (!change) throw notFound('Không tìm thấy buổi học đã đổi.');
  return change;
};

const without = (courseClass, change) => ({
  ...courseClass,
  sessionChanges: courseClass.sessionChanges.filter((item) => item !== change),
});

// Có originalDate: dời hoặc cho nghỉ một buổi trong lịch cố định. Không có: thêm buổi bù.
export function changeSession(classId, { originalDate, originalStartTime, isCancelled, date, startTime, endTime, note }) {
  return prisma.$transaction(async (tx) => {
    const courseClass = await lockOpenClass(tx, classId);
    if (!originalDate) {
      const data = { date, startTime, endTime, note };
      assertFree(courseClass, data);
      return (await tx.classSessionChange.create({ data: { ...data, classId } })).id;
    }

    const day = toDay(originalDate);
    const existing = courseClass.sessionChanges.find((item) => toDay(item.originalDate) === day && item.originalStartTime === originalStartTime);
    const plan = without(courseClass, existing);
    const original = listSessions(plan, day, day).find((item) => item.status === 'scheduled' && item.startTime === originalStartTime);
    if (!original) throw notFound('Không tìm thấy buổi học này trong lịch của lớp.');

    const data = isCancelled
      ? { isCancelled: true, date: originalDate, startTime: original.startTime, endTime: original.endTime, note }
      : { isCancelled: false, date, startTime, endTime, note };
    const marker = { ...data, id: 'moving', originalDate, originalStartTime };
    if (!isCancelled) assertFree({ ...plan, sessionChanges: [...plan.sessionChanges, marker] }, data, marker.id);
    const saved = await tx.classSessionChange.upsert({
      where: { classId_originalDate_originalStartTime: { classId, originalDate, originalStartTime } },
      create: { ...data, classId, originalDate, originalStartTime },
      update: data,
    });
    return saved.id;
  });
}

export async function updateExtraSession(classId, id, data) {
  await prisma.$transaction(async (tx) => {
    const courseClass = await lockOpenClass(tx, classId);
    const change = findChange(courseClass, id);
    if (change.originalDate) throw notFound('Buổi này không phải buổi bù.');
    assertFree(courseClass, data, id);
    await tx.classSessionChange.update({ where: { id }, data });
  });
}

// Buổi dời hoặc nghỉ trở về lịch cố định, buổi bù thì bị xóa.
export async function removeChange(classId, id) {
  await prisma.$transaction(async (tx) => {
    const courseClass = await lockOpenClass(tx, classId);
    const change = findChange(courseClass, id);
    if (change.originalDate) {
      const day = toDay(change.originalDate);
      const plan = without(courseClass, change);
      const original = listSessions(plan, day, day).find((item) => item.status === 'scheduled' && item.startTime === change.originalStartTime);
      if (original) {
        const others = listSessions(plan, day, day).filter((item) => item.startTime !== original.startTime && item.status !== 'cancelled');
        if (others.some((other) => overlaps(original, other))) {
          throw new AppError(409, 'CONFLICT', 'Lớp đã có buổi khác trùng giờ gốc của buổi này.');
        }
      }
    }
    await tx.classSessionChange.delete({ where: { id } });
  });
}
