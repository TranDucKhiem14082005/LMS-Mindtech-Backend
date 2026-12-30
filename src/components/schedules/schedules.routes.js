import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, parse } from '../../libraries/http.js';
import * as schedules from './schedules.service.js';
import { addDays } from './session-dates.js';

const MAX_DAYS = 62;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ không hợp lệ.');
const day = z.iso.date('Ngày không hợp lệ.');
const requiredDate = day.transform((value) => new Date(value));
const endsAfterStart = [({ startTime, endTime }) => !startTime || !endTime || endTime > startTime, { path: ['endTime'], message: 'Giờ kết thúc phải sau giờ bắt đầu.' }];

const calendarQuery = z
  .object({ from: day, to: day, classId: fields.id.optional() })
  .refine(({ from, to }) => to >= from && to <= addDays(from, MAX_DAYS), { path: ['to'], message: `Chỉ xem được tối đa ${MAX_DAYS} ngày.` });

const scheduleBody = z.object({
  slots: z
    .array(z.object({ weekday: z.number().int().min(1).max(7), startTime: time, endTime: time }).refine(...endsAfterStart))
    .max(14, 'Tối đa 14 giờ học mỗi tuần.'),
});

const session = { date: requiredDate, startTime: time, endTime: time, note: fields.text(200).default('') };
const extraBody = z.object(session).refine(...endsAfterStart);
const original = { originalDate: requiredDate, originalStartTime: time };
const cancelBody = z.object({ ...original, isCancelled: z.literal(true), note: session.note });
const moveBody = z.object({ ...original, ...session }).refine(...endsAfterStart);

function parseChange(body) {
  if (body?.isCancelled) return parse(cancelBody, body);
  return parse(body?.originalDate ? moveBody : extraBody, body);
}

export const schedulesRoutes = createRouter();
const adminOnly = requireRole('admin');

schedulesRoutes.get(
  '/calendar',
  handle(async (req, res) => {
    res.json({ data: await schedules.listCalendar(req.user, parse(calendarQuery, req.query)) });
  }),
);

schedulesRoutes.get(
  '/classes/:id/schedule',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await schedules.getSchedule(req.user, req.params.id) });
  }),
);

schedulesRoutes.put(
  '/classes/:id/schedule',
  adminOnly,
  handle(async (req, res) => {
    const { slots } = parse(scheduleBody, req.body);
    res.json({ data: await schedules.saveSchedule(req.user, req.params.id, slots) });
  }),
);

schedulesRoutes.post(
  '/classes/:id/session-changes',
  adminOnly,
  handle(async (req, res) => {
    const id = await schedules.changeSession(req.params.id, parseChange(req.body));
    res.status(201).json({ data: { id } });
  }),
);

schedulesRoutes.put(
  '/classes/:id/session-changes/:changeId',
  adminOnly,
  handle(async (req, res) => {
    await schedules.updateExtraSession(req.params.id, req.params.changeId, parse(extraBody, req.body));
    res.status(204).end();
  }),
);

schedulesRoutes.delete(
  '/classes/:id/session-changes/:changeId',
  adminOnly,
  handle(async (req, res) => {
    await schedules.removeChange(req.params.id, req.params.changeId);
    res.status(204).end();
  }),
);
