import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  answersFor, assign, createClass, createCourse, createLesson, createQuestion, createUser, enroll, opened, prisma, resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();
let admin, teacher, course, lesson, student;
beforeAll(async () => {
  [admin, teacher] = [await createUser('admin'), await createUser('teacher')];
});
beforeEach(async () => {
  course = await createCourse();
  lesson = await createLesson(course, 1, opened);
  student = await createUser('student');
  await Promise.all([enroll(course, student), assign(course, teacher)]);
  await student.api.get(`/lessons/${lesson.id}`);
});

const BODIES = {
  blank: { type: 'fill_blank', prompt: 'Robot có ___ bánh và ____ mắt', points: 2, options: [{ content: 'hai | 2' }, { content: 'Một' }] },
  order: { type: 'ordering', prompt: 'Xếp các bước', points: 3, options: ['Lắp', 'Nối dây', 'Chạy'].map((content) => ({ content })) },
  group: {
    type: 'true_false_group', prompt: 'Chọn đúng hoặc sai', points: 4,
    options: [{ content: 'Ý một', isCorrect: true }, { content: 'Ý hai', isCorrect: false }],
  },
  essay: { type: 'essay', prompt: 'Em hãy mô tả robot', points: 10, explanation: 'Gợi ý', options: [] },
};
const create = (body, user = admin) => user.api.post(`/lessons/${lesson.id}/questions`, body);
const quiz = async () => (await student.api.get(`/lessons/${lesson.id}/quiz`)).body.data.questions;
const submit = (...answers) => student.api.post(`/lessons/${lesson.id}/attempts`, { answers });
const submitEssay = async (text = 'Bài của em') => {
  const [question] = await quiz();
  return (await submit({ questionId: question.id, text })).body.data;
};
const grade = (attempt, body, user = teacher, position = 1) => user.api.put(`/attempts/${attempt.id}/answers/${position}/grade`, body);
const essays = async (query = '', user = teacher) => (await user.api.get(`/essays?courseId=${course.id}${query}`)).body;

describe('dạng câu hỏi mới', () => {
  it('chặn nội dung không hợp lệ', async () => {
    const invalid = [
      { ...BODIES.blank, prompt: 'Không có ô trống' },
      { ...BODIES.blank, options: [{ content: 'hai' }] },
      { ...BODIES.blank, options: [{ content: ' | ' }, { content: 'x' }] },
      { ...BODIES.order, options: BODIES.order.options.slice(1) },
      { ...BODIES.order, options: ['a', 'a', 'b'].map((content) => ({ content })) },
      { ...BODIES.group, options: BODIES.group.options.slice(1) },
      { ...BODIES.essay, options: [{ content: 'x' }] },
    ];
    for (const body of invalid) expect([body, (await create(body)).status]).toEqual([body, 400]);
    const { id } = (await create(BODIES.blank)).body.data;
    expect((await admin.api.patch(`/questions/${id}`, { prompt: 'Chỉ còn ___' })).status).toBe(400);
    expect((await admin.api.patch(`/questions/${id}`, { prompt: '___ và ___' })).status).toBe(200);
    expect((await admin.api.patch(`/questions/${id}`, { type: 'essay', options: [] })).body.data).toMatchObject({ type: 'essay', options: [] });
  });

  it('điền chỗ trống: không lộ đáp án, nhận mọi đáp án được chấp nhận, đúng hết mới có điểm', async () => {
    await create(BODIES.blank, teacher);
    const [{ id: questionId, options }] = await quiz();
    expect(options.map(({ content }) => content)).toEqual(['', '']);
    const send = (...texts) => submit({ questionId, blanks: texts.map((text, index) => ({ optionId: options[index].id, text })) });
    expect((await send(' HAI ', 'một')).body.data).toMatchObject({ score: 2, pendingCount: 0 });
    const wrong = (await send('2', 'ba')).body.data;
    expect(wrong).toMatchObject({ score: 0, answers: [{ isCorrect: false, earnedPoints: 0 }] });
    expect(wrong.answers[0].blanks).toEqual([
      { selected: '2', accepted: ['hai', '2'], isCorrect: true },
      { selected: 'ba', accepted: ['Một'], isCorrect: false },
    ]);
    for (const res of [await send('hai'), await send('hai', ' ')]) expect(res.status).toBe(422);
  });

  it('sắp xếp: thứ tự đưa ra luôn khác thứ tự đúng', async () => {
    const { options } = (await create(BODIES.order)).body.data;
    const right = options.map(({ id }) => id);
    for (let round = 0; round < 12; round += 1) expect((await quiz())[0].options.map(({ id }) => id)).not.toEqual(right);
    const [{ id: questionId }] = await quiz();
    expect((await submit({ questionId, optionIds: right })).body.data.score).toBe(3);
    const wrong = (await submit({ questionId, optionIds: [right[1], right[0], right[2]] })).body.data.answers[0];
    expect(wrong).toMatchObject({
      isCorrect: false,
      ordering: [{ selected: 'Nối dây', correct: 'Lắp' }, { selected: 'Lắp', correct: 'Nối dây' }, { selected: 'Chạy', correct: 'Chạy' }],
    });
    for (const optionIds of [right.slice(1), [right[0], right[0], right[1]]]) expect((await submit({ questionId, optionIds })).status).toBe(422);
  });

  it('đúng/sai nhiều ý: phải trả lời đủ và đúng hết', async () => {
    await create(BODIES.group);
    const [{ id: questionId, options }] = await quiz();
    expect(options[0]).toEqual({ id: expect.any(String), content: 'Ý một' });
    const send = (...values) => submit({ questionId, statements: values.map((isTrue, index) => ({ optionId: options[index].id, isTrue })) });
    expect((await send(true, false)).body.data.score).toBe(4);
    expect((await send(true, true)).body.data.answers[0]).toMatchObject({
      isCorrect: false,
      statements: [{ content: 'Ý một', selected: true, correct: true }, { content: 'Ý hai', selected: true, correct: false }],
    });
    expect((await send(true)).status).toBe(422);
  });
});

describe('câu tự luận', () => {
  it('nộp là hoàn thành bài, chờ chấm, chấm xong thì cộng điểm và báo học sinh một lần', async () => {
    await createQuestion(lesson, 1);
    await create(BODIES.essay);
    const [choice, essay] = await quiz();
    const base = answersFor([await prisma.question.findUnique({ where: { id: choice.id }, include: { options: true } })]).answers;
    const attempt = (await submit(...base, { questionId: essay.id, text: ' Robot của em ' })).body.data;
    expect(attempt).toMatchObject({ lessonCompleted: true, correctCount: 1, totalCount: 2, pendingCount: 1 });
    expect(attempt.answers[1]).toMatchObject({ isCorrect: null, earnedPoints: null, text: 'Robot của em', gradedAt: null });

    expect((await essays()).data).toEqual([
      expect.objectContaining({
        attemptId: attempt.id, position: 2, text: 'Robot của em', explanation: 'Gợi ý', points: 10, earnedPoints: null, gradedBy: null,
        student: { id: student.id, fullName: student.fullName }, class: { id: course.id, name: 'Lớp mặc định' }, lesson: { id: lesson.id, title: lesson.title },
      }),
    ]);
    expect((await teacher.api.get('/dashboard')).body.data.pendingEssays).toBeGreaterThan(0);

    for (const points of [-1, 11, 1.5, null]) expect((await grade(attempt, { points }, teacher, 2)).status).toBe(400);
    expect((await grade(attempt, { points: 1 }, teacher, 1)).status).toBe(409);
    expect((await grade(attempt, { points: 1 }, teacher, 9)).status).toBe(404);
    expect((await grade(attempt, { points: 1 }, student, 2)).status).toBe(403);

    const res = await grade(attempt, { points: 7, feedback: ' Tốt lắm ' }, teacher, 2);
    expect(res.body.data).toMatchObject({ earnedPoints: 7, feedback: 'Tốt lắm', gradedBy: { id: teacher.id } });
    const view = async () => (await student.api.get(`/attempts/${attempt.id}`)).body.data;
    expect(await view()).toMatchObject({ score: attempt.score + 7, pendingCount: 0, correctCount: 1, answers: [{}, { isCorrect: false, earnedPoints: 7, feedback: 'Tốt lắm' }] });

    await grade(attempt, { points: 10 }, admin, 2);
    expect(await view()).toMatchObject({ score: attempt.score + 10, correctCount: 2, answers: [{}, { isCorrect: true, feedback: 'Tốt lắm' }] });
    const notifications = (await student.api.get('/notifications')).body.data.filter(({ type }) => type === 'essay_graded');
    expect(notifications).toMatchObject([{ lesson: { id: lesson.id } }]);
    expect([(await essays()).meta.total, (await essays('&status=graded')).meta.total]).toEqual([0, 1]);
  });

  it('chấm đồng thời không làm sai tổng điểm', async () => {
    await create(BODIES.essay);
    const attempt = await submitEssay();
    await Promise.all([3, 5, 8].map((points) => grade(attempt, { points })));
    const { score, pendingCount, answers } = (await student.api.get(`/attempts/${attempt.id}`)).body.data;
    expect([score, pendingCount]).toEqual([answers[0].earnedPoints, 0]);
  });

  it('giáo viên chỉ thấy và chấm học sinh lớp mình; học sinh không vào được', async () => {
    await create(BODIES.essay);
    const attempt = await submitEssay();
    const outsider = await createUser('teacher');
    const other = await createClass(course);
    await assign(course, outsider, other);
    expect((await essays('', outsider)).data).toEqual([]);
    expect((await grade(attempt, { points: 1 }, outsider)).status).toBe(403);
    expect((await student.api.get('/essays')).status).toBe(403);
    expect((await essays(`&classId=${other.id}`, admin)).data).toEqual([]);
    expect((await essays(`&classId=${course.id}`, admin)).meta.total).toBe(1);
    expect((await essays('&q=khong-co')).meta.total).toBe(0);

    await admin.api.patch(`/lessons/${lesson.id}`, { isActive: false });
    expect([(await essays()).meta.total, (await essays('', admin)).meta.total]).toEqual([0, 1]);
  });

  it('giáo viên bị tắt quyền soạn câu hỏi vẫn chấm được bài lớp mình', async () => {
    await create(BODIES.essay);
    const attempt = await submitEssay();
    await admin.api.patch(`/courses/${course.id}/teachers/${teacher.id}`, { canManageQuestions: false });
    expect((await grade(attempt, { points: 4 })).status).toBe(200);
  });

  it('điểm cao nhất ưu tiên lượt đã chấm, trung bình bỏ qua lượt còn chờ', async () => {
    await create(BODIES.essay);
    const attempt = await submitEssay();
    const progress = async () => (await student.api.get(`/courses/${course.id}/progress`)).body.data.lessons[0];
    const rows = async () => (await admin.api.get(`/lessons/${lesson.id}/students`)).body.data[0];
    const average = async () => (await admin.api.get(`/courses/${course.id}/lesson-stats`)).body.data.lessons[0];
    expect((await progress()).best).toMatchObject({ score: 0, pendingCount: 1 });
    expect((await rows()).best).toEqual({ score: 0, maxScore: 10, pendingCount: 1 });
    expect(await average()).toMatchObject({ attemptedCount: 1, averageBestPercent: null });
    await grade(attempt, { points: 0 });
    await submitEssay('Lần hai');
    expect(await progress()).toMatchObject({ attemptCount: 2, best: { id: attempt.id, pendingCount: 0 } });
    expect((await average()).averageBestPercent).toBe(0);
  });
});
