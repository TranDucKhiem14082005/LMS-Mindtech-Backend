import { z } from 'zod';
import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, fields, handle, listQuery, parse, sendPage } from '../../libraries/http.js';
import { sendObject } from '../files/downloads.js';
import { receiveFile } from '../files/uploads.js';
import * as attempts from './attempts.service.js';
import * as essays from './essays.service.js';
import * as questions from './questions.service.js';

const createBody = z.object({
  type: z.enum(['single_choice', 'true_false', 'multiple_choice', 'short_answer', 'matching', 'fill_blank', 'ordering', 'true_false_group', 'essay']),
  prompt: fields.name(5000),
  explanation: fields.text(5000).optional(),
  points: z.number().int('Điểm phải là số nguyên.').min(1, 'Điểm từ 1 đến 100.').max(100, 'Điểm từ 1 đến 100.'),
  isActive: z.boolean().optional(),
  options: z.array(
    z.object({
      content: fields.name(1000),
      isCorrect: z.boolean().optional(),
      matchContent: fields.optionalText(1000).optional(),
    }),
  ),
});
const updateBody = createBody.partial();
const orderBody = z.object({ questionIds: z.array(fields.id).max(1000) });
// Dạng của từng câu trả lời phụ thuộc loại câu hỏi, kiểm tra lúc chấm.
const answersBody = z.object({ answers: z.array(z.unknown()).max(1000) });
const essaysQuery = listQuery({
  status: z.enum(['pending', 'graded']).default('pending'),
  courseId: fields.id.optional(),
  classId: fields.id.optional(),
});
const gradeBody = z.object({
  points: z.number().int('Điểm phải là số nguyên.').min(0, 'Điểm không được âm.'),
  feedback: fields.text(2000).optional(),
});
const attemptsParams = z.object({ studentId: fields.id.optional() });

export const quizzesRoutes = createRouter();
const staffOnly = requireRole('admin', 'teacher');
const studentOnly = requireRole('student');

quizzesRoutes.get(
  '/lessons/:id/questions',
  staffOnly,
  handle(async (req, res) => {
    res.json({ data: await questions.listQuestions(req.user, req.params.id) });
  }),
);

quizzesRoutes.post(
  '/lessons/:id/questions',
  staffOnly,
  handle(async (req, res) => {
    const body = parse(createBody, req.body);
    res.status(201).json({ data: await questions.createQuestion(req.user, req.params.id, body) });
  }),
);

quizzesRoutes.put(
  '/lessons/:id/questions/order',
  staffOnly,
  handle(async (req, res) => {
    const { questionIds } = parse(orderBody, req.body);
    res.json({ data: await questions.reorderQuestions(req.user, req.params.id, questionIds) });
  }),
);

quizzesRoutes.patch(
  '/questions/:id',
  staffOnly,
  handle(async (req, res) => {
    res.json({ data: await questions.updateQuestion(req.user, req.params.id, parse(updateBody, req.body)) });
  }),
);

quizzesRoutes.delete(
  '/questions/:id',
  staffOnly,
  handle(async (req, res) => {
    await questions.deleteQuestion(req.user, req.params.id);
    res.status(204).end();
  }),
);

quizzesRoutes.put(
  '/questions/:id/image',
  staffOnly,
  handle(async (req, res) => {
    const { id } = req.params;
    await questions.assertCanManageQuestion(req.user, id);
    const question = await receiveFile(req, { folder: 'questions', types: ['image'] }, (file) =>
      questions.setQuestionImage(req.user, id, file.key),
    );
    res.json({ data: question });
  }),
);

quizzesRoutes.delete(
  '/questions/:id/image',
  staffOnly,
  handle(async (req, res) => {
    await questions.setQuestionImage(req.user, req.params.id, null);
    res.status(204).end();
  }),
);

quizzesRoutes.get(
  '/questions/:id/image',
  handle(async (req, res) => {
    await sendObject(req, res, { key: await questions.getQuestionImage(req.user, req.params.id) });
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

quizzesRoutes.get(
  '/attempts/:id/answers/:position/image',
  handle(async (req, res) => {
    const { id, position } = req.params;
    await sendObject(req, res, { key: await attempts.getAttemptImage(req.user, id, position) });
  }),
);

quizzesRoutes.get(
  '/essays',
  staffOnly,
  handle(async (req, res) => {
    const query = parse(essaysQuery, req.query);
    sendPage(res, query, await essays.listEssays(req.user, query));
  }),
);

quizzesRoutes.put(
  '/attempts/:id/answers/:position/grade',
  staffOnly,
  handle(async (req, res) => {
    const { id, position } = req.params;
    res.json({ data: await essays.gradeEssay(req.user, id, position, parse(gradeBody, req.body)) });
  }),
);
