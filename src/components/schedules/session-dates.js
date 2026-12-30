const DAY_MS = 86_400_000;

export const toDay = (date) => date?.toISOString().slice(0, 10) ?? null;
export const toDate = (day) => new Date(`${day}T00:00:00.000Z`);
export const addDays = (day, count) => toDay(new Date(toDate(day).getTime() + count * DAY_MS));
export const weekdayOf = (day) => toDate(day).getUTCDay() || 7;

const vietnamDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
export const dayInVietnam = (date = new Date()) => vietnamDay.format(date);

const latest = (days) => days.filter(Boolean).reduce((a, b) => (a > b ? a : b));
const earliest = (days) => days.filter(Boolean).reduce((a, b) => (a < b ? a : b));

const keyOf = (day, startTime) => `${day} ${startTime}`;

const byTime = (a, b) => keyOf(a.date, a.startTime).localeCompare(keyOf(b.date, b.startTime));

function* weeklyDays(slot, from, to) {
  for (let day = addDays(from, (slot.weekday - weekdayOf(from) + 7) % 7); day <= to; day = addDays(day, 7)) yield day;
}

function statusOf({ originalDate, isCancelled }) {
  if (!originalDate) return 'extra';
  return isCancelled ? 'cancelled' : 'moved';
}

const fromChange = (change) => ({
  changeId: change.id,
  date: toDay(change.date),
  startTime: change.startTime,
  endTime: change.endTime,
  status: statusOf(change),
  originalDate: toDay(change.originalDate),
  originalStartTime: change.originalStartTime,
  note: change.note,
});

// Buổi học của một lớp trong khoảng [from, to], ngày ở dạng YYYY-MM-DD. Lớp đã kết thúc không còn buổi sau hôm nay.
export function listSessions({ status, startDate, endDate, scheduleSlots, sessionChanges }, from, to, today = dayInVietnam()) {
  const last = status === 'finished' ? earliest([to, today]) : to;
  const changed = new Set(
    sessionChanges.filter(({ originalDate }) => originalDate).map((change) => keyOf(toDay(change.originalDate), change.originalStartTime)),
  );
  const sessions = sessionChanges.map(fromChange).filter(({ date }) => date >= from && date <= last);
  if (!startDate) return sessions.sort(byTime);

  for (const slot of scheduleSlots) {
    const first = latest([from, toDay(startDate), toDay(slot.fromDate)]);
    const end = earliest([last, toDay(endDate), toDay(slot.toDate)]);
    for (const day of weeklyDays(slot, first, end)) {
      if (changed.has(keyOf(day, slot.startTime))) continue;
      sessions.push({
        changeId: null,
        date: day,
        startTime: slot.startTime,
        endTime: slot.endTime,
        status: 'scheduled',
        originalDate: day,
        originalStartTime: slot.startTime,
        note: '',
      });
    }
  }
  return sessions.sort(byTime);
}

export const overlaps = (a, b) => a.startTime < b.endTime && b.startTime < a.endTime;
