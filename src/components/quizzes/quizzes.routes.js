import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, parse } from '../../libraries/http.js';
import * as attempts from './attempts.service.js';
import * as questions from './questions.service.js';

const createBody = z.object({
  type: z.enum(['single_choice', 'true_false']),
  prompt: fields.name(5000),
  points: z.number().int('Điểm phải là số nguyên.').min(1, 'Điểm từ 1 đến 100.').max(100, 'Điểm từ 1 đến 100.'),
  isActive: z.boolean().optional(),
  options: z.array(z.object({ content: fields.name(1000), isCorrect: z.boolean() })),
});
const updateBody = createBody.partial();
const orderBody = z.object({ questionIds: z.array(fields.id).max(1000) });
const answersBody = z.object({
  answers: z.array(z.object({ questionId: z.string().toLowerCase(), optionId: z.string().toLowerCase() })).max(1000),
});
const attemptsParams = z.object({ studentId: fields.id.optional() });

export const quizzesRoutes = createRouter();
const adminOnly = requireRole('admin');
const studentOnly = requireRole('student');

quizzesRoutes.get(
  '/lessons/:id/questions',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await questions.listQuestions(req.user, req.params.id) });
  }),
);

quizzesRoutes.post(
  '/lessons/:id/questions',
  adminOnly,
  handle(async (req, res) => {
    const body = parse(createBody, req.body);
    res.status(201).json({ data: await questions.createQuestion(req.user, req.params.id, body) });
  }),
);

quizzesRoutes.put(
  '/lessons/:id/questions/order',
  adminOnly,
  handle(async (req, res) => {
    const { questionIds } = parse(orderBody, req.body);
    res.json({ data: await questions.reorderQuestions(req.user, req.params.id, questionIds) });
  }),
);

quizzesRoutes.patch(
  '/questions/:id',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await questions.updateQuestion(req.params.id, parse(updateBody, req.body)) });
  }),
);

quizzesRoutes.delete(
  '/questions/:id',
  adminOnly,
  handle(async (req, res) => {
    await questions.deleteQuestion(req.params.id);
    res.status(204).end();
  }),
);

quizzesRoutes.get(
  '/lessons/:id/quiz',
  studentOnly,
  handle(async (req, res) => {
    res.json({ data: await attempts.getQuiz(req.user, req.params.id) });
  }),
);

quizzesRoutes.post(
  '/lessons/:id/attempts',
  studentOnly,
  handle(async (req, res) => {
    const { answers } = parse(answersBody, req.body);
    res.status(201).json({ data: await attempts.submitAttempt(req.user, req.params.id, answers) });
  }),
);

quizzesRoutes.get(
  '/lessons/:id/attempts',
  handle(async (req, res) => {
    const { studentId } = parse(attemptsParams, req.query);
    res.json({ data: await attempts.listAttempts(req.user, req.params.id, studentId) });
  }),
);

quizzesRoutes.get(
  '/attempts/:id',
  handle(async (req, res) => {
    res.json({ data: await attempts.getAttempt(req.user, req.params.id) });
  }),
);
