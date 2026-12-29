import { z } from 'zod';
import { fields } from '../../libraries/http.js';

const wholeNumber = (min, max, message) => z.number().int(message).min(min, message).max(max, message);
const session = wholeNumber(1, 200, 'Buổi học từ 1 đến 200.');

const curriculumModule = z
  .object({
    fromSession: session,
    toSession: session,
    title: fields.name(200),
    content: fields.text(2000).default(''),
    output: fields.text(2000).default(''),
  })
  .refine(({ fromSession, toSession }) => toSession >= fromSession, {
    path: ['toSession'],
    message: 'Buổi kết thúc phải bằng hoặc lớn hơn buổi bắt đầu.',
  });

export const curriculumFields = {
  sessionCount: wholeNumber(1, 200, 'Số buổi từ 1 đến 200.').nullable().optional(),
  sessionMinutes: wholeNumber(1, 600, 'Số phút mỗi buổi từ 1 đến 600.').nullable().optional(),
  curriculum: z
    .object({
      outcomes: z.array(fields.name(500)).max(30, 'Tối đa 30 chuẩn đầu ra.').default([]),
      modules: z.array(curriculumModule).max(60, 'Tối đa 60 nhóm buổi.').default([]),
      foundation: fields.text(2000).default(''),
      nextSteps: fields.text(2000).default(''),
    })
    .optional(),
};
