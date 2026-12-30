import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, dayInVietnam, listSessions, toDate, weekdayOf } from '../src/components/schedules/session-dates.js';
import { MISSING_ID, assign, createClass, createCourse, createUser, enroll, prisma, resetDatabaseHooks } from './helpers/api.js';

resetDatabaseHooks();
let admin;
beforeAll(async () => {
  admin = await createUser('admin');
});

const today = dayInVietnam();
const slot = (weekday, startTime = '14:00', endTime = '15:30') => ({ weekday, startTime, endTime });
const brief = (sessions) => sessions.map(({ date, startTime, status }) => `${date} ${startTime} ${status}`);

describe('tính buổi học', () => {
  const plan = (data) => ({ status: 'active', startDate: toDate('2026-03-01'), endDate: null, scheduleSlots: [], sessionChanges: [], ...data });
  const row = (weekday, data = {}) => ({ ...slot(weekday), fromDate: null, toDate: null, ...data });

  it('lặp hằng tuần trong thời gian của lớp', () => {
    const item = plan({ startDate: toDate('2026-03-08'), endDate: toDate('2026-03-21'), scheduleSlots: [row(6), row(7, { startTime: '08:00', endTime: '09:30' })] });
    expect(brief(listSessions(item, '2026-03-01', '2026-03-31'))).toEqual([
      '2026-03-08 08:00 scheduled', '2026-03-14 14:00 scheduled', '2026-03-15 08:00 scheduled', '2026-03-21 14:00 scheduled',
    ]);
    expect(listSessions({ ...item, startDate: null }, '2026-03-01', '2026-03-31')).toEqual([]);
  });

  it('lớp đã kết thúc không còn buổi sau hôm nay', () => {
    const item = plan({ status: 'finished', scheduleSlots: [row(7)] });
    expect(brief(listSessions(item, '2026-03-01', '2026-03-31', '2026-03-10'))).toEqual(['2026-03-01 14:00 scheduled', '2026-03-08 14:00 scheduled']);
  });

  it('giờ học đã khép và giờ học mới không chồng lên nhau', () => {
    const item = plan({ scheduleSlots: [row(7, { toDate: toDate('2026-03-14') }), row(6, { fromDate: toDate('2026-03-15') })] });
    expect(brief(listSessions(item, '2026-03-01', '2026-03-31'))).toEqual([
      '2026-03-01 14:00 scheduled', '2026-03-08 14:00 scheduled', '2026-03-21 14:00 scheduled', '2026-03-28 14:00 scheduled',
    ]);
  });
});

describe('API lịch', () => {
  let course, courseClass, base, day;
  const calendar = async (user = admin, from = today, to = addDays(today, 27), extra = {}) =>
    (await user.api.get('/calendar').query({ from, to, ...extra })).body.data;
  const put = (slots) => admin.api.put(`${base}/schedule`, { slots });
  const change = (body) => admin.api.post(`${base}/session-changes`, body);
  const fieldOf = ({ status, body }) => [status, body.error?.details?.[0].field];

  beforeEach(async () => {
    course = await createCourse();
    courseClass = await createClass(course, { name: 'Lớp A', status: 'active', startDate: toDate(addDays(today, -28)) });
    base = `/classes/${courseClass.id}`;
    day = addDays(today, 7);
  });
  const mine = (sessions) => sessions.filter((item) => item.class.id === courseClass.id);

  it('đặt lịch tuần rồi giáo viên và học sinh đúng lớp thấy lịch, người khác không thấy', async () => {
    const [teacher, student, otherTeacher, otherStudent, waiting] = await Promise.all(['teacher', 'student', 'teacher', 'student', 'student'].map((role) => createUser(role)));
    const otherClass = await createClass(course, { name: 'Lớp B', status: 'active' });
    await assign(course, teacher, courseClass);
    await assign(course, otherTeacher, otherClass);
    await enroll(course, student, 'granted', courseClass);
    await enroll(course, otherStudent, 'granted', otherClass);
    await enroll(course, waiting, 'pending');

    const saved = await put([slot(weekdayOf(day))]);
    expect([saved.status, saved.body.data]).toEqual([200, { slots: [slot(weekdayOf(day))] }]);
    expect((await teacher.api.get(base)).body.data.weeklySlots).toEqual([slot(weekdayOf(day))]);
    expect((await teacher.api.get('/dashboard')).body.data.classes[0].weeklySlots).toEqual([slot(weekdayOf(day))]);
    for (const user of [teacher, student]) {
      const sessions = await calendar(user);
      expect(sessions.map(({ date }) => date)).toEqual([0, 7, 14, 21].map((count) => addDays(today, count)));
      expect(sessions[0]).toEqual({
        id: `${courseClass.id}:${today}:14:00`, changeId: null, date: today, startTime: '14:00', endTime: '15:30', status: 'scheduled',
        originalDate: today, originalStartTime: '14:00', note: '', class: { id: courseClass.id, name: 'Lớp A' },
        course: { id: course.id, name: course.name }, teachers: [teacher.fullName],
      });
    }
    for (const user of [otherTeacher, otherStudent, waiting]) expect(await calendar(user)).toEqual([]);
    expect((await otherTeacher.api.get('/calendar').query({ from: today, to: today, classId: courseClass.id })).status).toBe(403);

    await prisma.enrollment.updateMany({ where: { studentId: student.id }, data: { status: 'revoked' } });
    expect(await calendar(student)).toEqual([]);
    await prisma.course.update({ where: { id: course.id }, data: { status: 'inactive' } });
    expect(await calendar(otherStudent)).toEqual([]);
  });

  it('chỉ Admin sửa được lịch', async () => {
    const teacher = await createUser('teacher');
    const student = await createUser('student');
    await assign(course, teacher, courseClass);
    await enroll(course, student, 'granted', courseClass);
    for (const { api } of [teacher, student]) {
      const responses = [
        await api.get(`${base}/schedule`), await api.put(`${base}/schedule`, { slots: [] }), await api.post(`${base}/session-changes`, {}),
        await api.put(`${base}/session-changes/${MISSING_ID}`, {}), await api.delete(`${base}/session-changes/${MISSING_ID}`),
      ];
      expect(responses.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403]);
    }
  });

  it('kiểm tra dữ liệu nhập', async () => {
    expect(fieldOf(await put([slot(1, '15:00', '14:00')]))).toEqual([400, 'slots.0.endTime']);
    expect(fieldOf(await put([slot(8)]))).toEqual([400, 'slots.0.weekday']);
    expect(fieldOf(await put([slot(1, '9:00')]))).toEqual([400, 'slots.0.startTime']);
    expect(fieldOf(await put([slot(1), slot(1, '15:00', '16:00')]))).toEqual([400, 'slots.1.startTime']);
    expect((await put([slot(1), slot(1, '15:30', '17:00')])).status).toBe(200);
    expect(fieldOf(await admin.api.get('/calendar').query({ from: today, to: addDays(today, 63) }))).toEqual([400, 'to']);
    expect((await admin.api.get('/calendar')).status).toBe(400);
    expect((await admin.api.get(`/classes/${MISSING_ID}/schedule`)).status).toBe(404);
    expect((await admin.api.put(`/classes/${MISSING_ID}/schedule`, { slots: [] })).status).toBe(404);

    await prisma.courseClass.update({ where: { id: courseClass.id }, data: { startDate: null } });
    expect(fieldOf(await put([slot(2)]))).toEqual([400, 'slots']);
    await prisma.courseClass.update({ where: { id: courseClass.id }, data: { status: 'finished' } });
    for (const res of [await put([]), await change({ date: day, startTime: '08:00', endTime: '09:00' })]) {
      expect([res.status, res.body.error.code]).toEqual([409, 'CLASS_FINISHED']);
    }
  });

  it('dời, cho nghỉ, khôi phục một buổi', async () => {
    await put([slot(weekdayOf(day))]);
    const original = { originalDate: day, originalStartTime: '14:00' };
    const moved = await change({ ...original, date: addDays(day, 1), startTime: '08:00', endTime: '09:30', note: 'Dời vì nghỉ lễ' });
    expect(moved.status).toBe(201);
    const sessions = mine(await calendar(admin, day, addDays(day, 6)));
    expect(sessions).toMatchObject([{ date: addDays(day, 1), startTime: '08:00', status: 'moved', ...original, note: 'Dời vì nghỉ lễ' }]);

    const cancelled = await change({ ...original, isCancelled: true });
    expect(cancelled.body.data.id).toBe(moved.body.data.id);
    expect(brief(mine(await calendar(admin, day, addDays(day, 6))))).toEqual([`${day} 14:00 cancelled`]);

    expect((await admin.api.delete(`${base}/session-changes/${moved.body.data.id}`)).status).toBe(204);
    expect(brief(mine(await calendar(admin, day, addDays(day, 6))))).toEqual([`${day} 14:00 scheduled`]);
    expect((await admin.api.delete(`${base}/session-changes/${moved.body.data.id}`)).status).toBe(404);
    expect((await change({ ...original, originalDate: addDays(day, 1), isCancelled: true })).status).toBe(404);
  });

  it('buổi bù: thêm, sửa, xóa; không trùng giờ buổi khác của lớp', async () => {
    await put([slot(weekdayOf(day))]);
    expect(fieldOf(await change({ date: day, startTime: '15:00', endTime: '16:00' }))).toEqual([400, 'startTime']);
    const extra = await change({ date: day, startTime: '15:30', endTime: '17:00', note: 'Học bù' });
    const path = `${base}/session-changes/${extra.body.data.id}`;
    expect(brief(mine(await calendar(admin, day, day)))).toEqual([`${day} 14:00 scheduled`, `${day} 15:30 extra`]);
    expect(fieldOf(await admin.api.put(path, { date: day, startTime: '14:30', endTime: '15:45' }))).toEqual([400, 'startTime']);
    expect((await admin.api.put(path, { date: day, startTime: '16:00', endTime: '17:00' })).status).toBe(204);
    expect(fieldOf(await change({ originalDate: day, originalStartTime: '14:00', date: day, startTime: '16:30', endTime: '18:00' }))).toEqual([400, 'startTime']);
    expect((await change({ originalDate: day, originalStartTime: '14:00', date: day, startTime: '14:30', endTime: '16:00' })).status).toBe(201);
    expect((await admin.api.delete(path)).status).toBe(204);
    expect(brief(mine(await calendar(admin, day, day)))).toEqual([`${day} 14:30 moved`]);
  });

  it('không khôi phục buổi về giờ đã có buổi khác', async () => {
    await put([slot(weekdayOf(day))]);
    const cancelled = await change({ originalDate: day, originalStartTime: '14:00', isCancelled: true });
    await change({ date: day, startTime: '14:30', endTime: '15:00' });
    expect((await admin.api.delete(`${base}/session-changes/${cancelled.body.data.id}`)).status).toBe(409);
  });

  it('đổi lịch tuần chỉ tính từ hôm nay, buổi đã qua giữ nguyên', async () => {
    const [oldDay, newDay] = [weekdayOf(day), weekdayOf(addDays(day, 1))];
    await put([slot(oldDay)]);
    await prisma.classScheduleSlot.updateMany({ where: { classId: courseClass.id }, data: { createdAt: new Date(Date.now() - 3 * 86_400_000) } });
    await change({ originalDate: day, originalStartTime: '14:00', isCancelled: true });
    await change({ originalDate: addDays(day, -14), originalStartTime: '14:00', isCancelled: true });
    expect((await put([slot(newDay)])).body.data.slots).toEqual([slot(newDay)]);
    expect(brief(mine(await calendar(admin, addDays(today, -14), addDays(today, 13))))).toEqual([
      `${addDays(today, -14)} 14:00 scheduled`, `${addDays(today, -7)} 14:00 cancelled`, `${addDays(today, 1)} 14:00 scheduled`, `${addDays(today, 8)} 14:00 scheduled`,
    ]);
  });

  it('sửa lịch vừa đặt trong ngày thì thay cả các buổi đã qua; xóa lớp xóa luôn lịch', async () => {
    await put([slot(weekdayOf(day))]);
    await put([slot(weekdayOf(day), '09:00', '10:00')]);
    expect(brief(mine(await calendar(admin, addDays(today, -7), today)))).toEqual([`${addDays(today, -7)} 09:00 scheduled`, `${today} 09:00 scheduled`]);
    expect((await admin.api.delete(base)).status).toBe(204);
    expect(await prisma.classScheduleSlot.count({ where: { classId: courseClass.id } })).toBe(0);
  });
});
