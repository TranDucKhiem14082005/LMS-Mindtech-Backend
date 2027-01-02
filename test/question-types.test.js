import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  answersFor, assign, createCourse, createLesson, createQuestion, createUser, enroll, opened, closePath, prisma, resetDatabaseHooks,
} from './helpers/api.js';
import { testEnv } from './helpers/env.js';

resetDatabaseHooks();
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 1)]);
const env = testEnv(Number(process.env.VITEST_POOL_ID));
const s3 = new S3Client({
  endpoint: `http://${env.MINIO_ENDPOINT}:${env.MINIO_PORT}`,
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: env.MINIO_ACCESS_KEY, secretAccessKey: env.MINIO_SECRET_KEY },
});
const imageKeys = async () =>
  ((await s3.send(new ListObjectsV2Command({ Bucket: env.MINIO_BUCKET, Prefix: 'questions/' }))).Contents ?? []).map(({ Key }) => Key);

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

const option = (content, isCorrect) => ({ content, isCorrect });
const BODIES = {
  multiple: { type: 'multiple_choice', prompt: 'Nhiều', points: 3, explanation: 'BÍ MẬT', options: [option('a', true), option('b', true), option('c', false)] },
  short: { type: 'short_answer', prompt: 'Ngắn', points: 2, explanation: 'BÍ MẬT', options: [{ content: 'Đáp Án Kín' }, { content: 'kín 2', isCorrect: true }] },
  matching: {
    type: 'matching', prompt: 'Ghép', points: 4, explanation: 'BÍ MẬT',
    options: ['1', '2', '3', '4', '5'].map((n) => ({ content: `Trái ${n}`, matchContent: `Phải ${n}` })),
  },
};
const auto = { earnedPoints: 0, feedback: '', gradedAt: null };
const create = (body, user = admin) => user.api.post(`/lessons/${lesson.id}/questions`, body);
const quiz = async (user = student) => (await user.api.get(`/lessons/${lesson.id}/quiz`)).body.data.questions;
const submit = (answers, user = student) => user.api.post(`/lessons/${lesson.id}/attempts`, { answers });
const answerOne = async (answer) => (await submit([answer])).body.data?.answers[0].isCorrect;
const allow = (canManageQuestions, user = admin) =>
  user.api.patch(`/courses/${course.id}/teachers/${teacher.id}`, { canManageQuestions });

describe('soạn các loại câu hỏi', () => {
  it('nhận ba loại mới, trả đúng trường và không lộ matchId', async () => {
    const multiple = (await create(BODIES.multiple)).body.data;
    expect(multiple).toMatchObject({ explanation: 'BÍ MẬT', hasImage: false, position: 1 });
    const short = (await create(BODIES.short)).body.data;
    expect(short.options.map(({ isCorrect }) => isCorrect)).toEqual([true, true]);
    const res = await create(BODIES.matching);
    expect(res.status).toBe(201);
    expect(res.body.data.options[0]).toEqual({ id: expect.any(String), content: 'Trái 1', isCorrect: false, matchContent: 'Phải 1', position: 1 });
    expect(res.text).not.toMatch(/matchId|imageKey/);
  });

  it('chặn lựa chọn không hợp lệ theo từng loại', async () => {
    const many = (count, isCorrect = true) => Array.from({ length: count }, (_, index) => option(`o${index}`, isCorrect));
    const pair = (content, matchContent) => ({ content, matchContent });
    const invalid = [
      ['multiple', [option('a', true), option('b', false)]], ['multiple', many(9)], ['multiple', many(1)],
      ['short', []], ['short', many(11)], ['short', [option('a', false)]], ['short', [option('x'.repeat(501), true)]],
      ['matching', [pair('a', 'x')]], ['matching', [pair('a', 'x'), pair('a', 'y')]], ['matching', [pair('a', 'x'), pair('b', 'x ')]],
      ['matching', [pair('a', 'x'), pair('b')]], ['matching', Array.from({ length: 9 }, (_, index) => pair(`a${index}`, `b${index}`))],
    ];
    for (const [kind, options] of invalid) {
      expect([kind, options.length, (await create({ ...BODIES[kind], options })).status]).toEqual([kind, options.length, 400]);
    }
    expect((await create({ ...BODIES.short, explanation: 'x'.repeat(5001) })).status).toBe(400);
    expect(await prisma.question.count({ where: { lessonId: lesson.id } })).toBe(0);
  });

  it('đổi loại mà không gửi lựa chọn thì kiểm tra lựa chọn đang có', async () => {
    const { id } = (await create(BODIES.multiple)).body.data;
    for (const type of ['single_choice', 'short_answer', 'matching']) {
      expect([type, (await admin.api.patch(`/questions/${id}`, { type })).status]).toEqual([type, 400]);
    }
    const res = await admin.api.patch(`/questions/${id}`, { type: 'matching', options: BODIES.matching.options });
    expect([res.status, res.body.data.options.length]).toEqual([200, 5]);
    expect((await admin.api.patch(`/questions/${id}`, { type: 'multiple_choice' })).status).toBe(400);
  });
});

describe('làm bài với các loại câu hỏi', () => {
  it('đề không lộ đáp án, giải thích hoặc cặp ghép nối', async () => {
    for (const body of Object.values(BODIES)) await create(body);
    const res = await student.api.get(`/lessons/${lesson.id}/quiz`);
    expect(res.text).not.toMatch(/correct|explanation|BÍ MẬT|kín|matchContent|matchId|imageKey/i);
    const [multiple, short, matching] = res.body.data.questions;
    expect([multiple.options.length, multiple.matches, short.options, short.matches]).toEqual([3, [], [], []]);
    expect(matching.options.map(({ content }) => content)).toEqual([1, 2, 3, 4, 5].map((n) => `Trái ${n}`));
    expect(matching.matches.map(({ content }) => content).sort()).toEqual([1, 2, 3, 4, 5].map((n) => `Phải ${n}`));
    const optionIds = matching.options.map(({ id }) => id);
    expect(matching.matches.some(({ id }) => optionIds.includes(id))).toBe(false);
    const orders = new Set();
    for (let round = 0; round < 8; round += 1) orders.add((await quiz())[2].matches.map(({ id }) => id).join());
    expect(orders.size).toBeGreaterThan(1);
  });

  it('câu nhiều đáp án phải đúng hết', async () => {
    const { id: questionId, options } = (await create(BODIES.multiple)).body.data;
    const [a, b, c] = options.map(({ id }) => id);
    expect(await answerOne({ questionId, optionIds: [b, a] })).toBe(true);
    expect(await answerOne({ questionId, optionIds: [a] })).toBe(false);
    const res = await submit([{ questionId, optionIds: [a, b, c] }]);
    expect(res.body.data).toMatchObject({ score: 0, maxScore: 3 });
    expect(res.body.data.answers[0]).toEqual({
      position: 1, type: 'multiple_choice', prompt: 'Nhiều', explanation: 'BÍ MẬT', hasImage: false, points: 3, isCorrect: false, ...auto,
      options: [{ id: a, content: 'a' }, { id: b, content: 'b' }, { id: c, content: 'c' }],
      selectedOptionIds: [a, b, c], correctOptionIds: [a, b], text: null, acceptedAnswers: [], pairs: [],
    });
  });

  it('câu trả lời ngắn bỏ qua hoa thường, khoảng trắng thừa nhưng phân biệt dấu', async () => {
    const { id: questionId } = (await create(BODIES.short)).body.data;
    expect(await answerOne({ questionId, text: '  đáp   ÁN kín ' })).toBe(true);
    expect(await answerOne({ questionId, text: 'đáp án kín'.normalize('NFD') })).toBe(true);
    expect(await answerOne({ questionId, text: 'KÍN 2' })).toBe(true);
    expect(await answerOne({ questionId, text: 'dap an kin' })).toBe(false);
    const { answers } = (await submit([{ questionId, text: 'sai' }])).body.data;
    expect(answers[0]).toMatchObject({ text: 'sai', acceptedAnswers: ['Đáp Án Kín', 'kín 2'], options: [], selectedOptionIds: [], correctOptionIds: [] });
  });

  it('câu ghép nối phải đúng mọi cặp', async () => {
    const { id: questionId } = (await create(BODIES.matching)).body.data;
    const [{ options, matches }] = await quiz();
    const right = options.map(({ id, content }) => ({
      optionId: id, matchId: matches.find((match) => match.content === content.replace('Trái', 'Phải')).id,
    }));
    expect(await answerOne({ questionId, pairs: right })).toBe(true);
    const swapped = right.map((pair, index) => (index < 2 ? { ...pair, matchId: right[1 - index].matchId } : pair));
    const res = await submit([{ questionId, pairs: swapped }]);
    expect(res.body.data.answers[0].isCorrect).toBe(false);
    expect(res.body.data.answers[0].pairs.slice(0, 3)).toEqual([
      { content: 'Trái 1', selected: 'Phải 2', correct: 'Phải 1' },
      { content: 'Trái 2', selected: 'Phải 1', correct: 'Phải 2' },
      { content: 'Trái 3', selected: 'Phải 3', correct: 'Phải 3' },
    ]);
    const invalid = [right.slice(1), [...right.slice(1), right[1]], right.map((pair) => ({ ...pair, matchId: right[0].matchId })), right.map(({ optionId }) => ({ optionId, matchId: optionId }))];
    for (const pairs of invalid) expect((await submit([{ questionId, pairs }])).status).toBe(422);
  });

  it('sai dạng câu trả lời trả 422', async () => {
    const [multiple, short] = [(await create(BODIES.multiple)).body.data, (await create(BODIES.short)).body.data];
    const good = [{ questionId: multiple.id, optionIds: [multiple.options[0].id] }, { questionId: short.id, text: 'x' }];
    const [a] = good[0].optionIds;
    const badMultiple = [{ optionIds: [] }, { optionIds: [a, a] }, { optionIds: ['x'] }, { optionId: a }, { optionIds: a }];
    const badShort = [{ text: '  ' }, { text: 'x'.repeat(501) }, { text: 5 }, {}];
    const bodies = [
      ...badMultiple.map((bad) => [{ questionId: multiple.id, ...bad }, good[1]]),
      ...badShort.map((bad) => [good[0], { questionId: short.id, ...bad }]),
    ];
    for (const answers of bodies) {
      const res = await submit(answers);
      expect([res.status, res.body.error?.code]).toEqual([422, 'QUIZ_INCOMPLETE']);
    }
    expect((await submit(good)).status).toBe(201);
  });

  it('lượt làm cũ vẫn đọc được theo dạng mới', async () => {
    const question = await createQuestion(lesson);
    const options = question.options.map(({ id, content }) => ({ id, content }));
    const attempt = await prisma.quizAttempt.create({
      data: {
        lessonId: lesson.id, userId: student.id, score: 0, maxScore: 2, correctCount: 0, totalCount: 1,
        answers: {
          create: [{
            questionId: question.id, position: 1, selectedOptionId: options[1].id, isCorrect: false,
            questionSnapshot: { type: 'single_choice', prompt: 'Cũ', points: 2, options, correctOptionId: options[0].id },
          }],
        },
      },
    });
    expect((await student.api.get(`/attempts/${attempt.id}`)).body.data.answers).toEqual([{
      position: 1, type: 'single_choice', prompt: 'Cũ', explanation: '', hasImage: false, points: 2, isCorrect: false, ...auto, options,
      selectedOptionIds: [options[1].id], correctOptionIds: [options[0].id], text: null, acceptedAnswers: [], pairs: [],
    }]);
    expect((await student.api.get(`/attempts/${attempt.id}/answers/1/image`)).status).toBe(404);
  });
});

describe('ảnh câu hỏi', () => {
  const put = (id, user = admin, content = PNG, name = 'a.png') => user.api.put(`/questions/${id}/image`).attach('file', content, name);

  it('chỉ nhận ảnh, xem theo đúng quyền', async () => {
    const [active, inactive] = [await createQuestion(lesson, 1), await createQuestion(lesson, 2, { isActive: false })];
    expect((await put(active.id, admin, Buffer.from('%PDF-1.7 abcdefgh'), 'a.pdf')).status).toBe(415);
    const res = await put(active.id);
    expect([res.status, res.body.data.hasImage]).toEqual([200, true]);
    await put(inactive.id);
    const status = async (user, id) => (await user.api.get(`/questions/${id}/image`)).status;
    expect((await quiz())[0].hasImage).toBe(true);
    expect([await status(admin, active.id), await status(student, active.id), await status(student, inactive.id)]).toEqual([200, 200, 403]);
    expect([await status(teacher, active.id), await status(await createUser('student'), active.id)]).toEqual([200, 403]);
    expect((await put(active.id, student)).status).toBe(403);
    await admin.api.post(closePath(lesson));
    expect(await status(student, active.id)).toBe(403);
  });

  it('thay ảnh, xóa ảnh, xóa câu hỏi: chỉ giữ tệp đã nằm trong lượt làm', async () => {
    const question = await createQuestion(lesson);
    const before = await imageKeys();
    const added = async () => (await imageKeys()).filter((key) => !before.includes(key)).length;
    await put(question.id);
    await put(question.id);
    expect(await added()).toBe(1);
    expect((await admin.api.delete(`/questions/${question.id}/image`)).status).toBe(204);
    expect(await added()).toBe(0);

    await put(question.id);
    const attempt = (await submit(answersFor([question]).answers)).body.data;
    expect(attempt.answers[0].hasImage).toBe(true);
    await put(question.id);
    expect(await added()).toBe(2);
    expect((await admin.api.delete(`/questions/${question.id}`)).status).toBe(204);
    expect(await added()).toBe(1);

    const image = (user, position = 1) => user.api.get(`/attempts/${attempt.id}/answers/${position}/image`);
    const own = await image(student);
    expect([own.status, own.headers['content-type']]).toEqual([200, 'image/png']);
    expect([(await image(teacher)).status, (await image(await createUser('student'))).status]).toEqual([200, 403]);
    expect([(await image(student, 2)).status, (await image(student, 'x')).status]).toEqual([404, 404]);
  });

  it('xóa bài học và khóa học thì dọn ảnh câu hỏi', async () => {
    const before = await imageKeys();
    const other = await createCourse();
    const lessons = [await createLesson(other, 1), await createLesson(other, 2)];
    for (const item of lessons) await put((await createQuestion(item)).id);
    expect(await imageKeys()).toHaveLength(before.length + 2);
    expect((await admin.api.delete(`/lessons/${lessons[0].id}`)).status).toBe(204);
    expect(await imageKeys()).toHaveLength(before.length + 1);
    expect((await admin.api.delete(`/courses/${other.id}`)).status).toBe(204);
    expect(await imageKeys()).toEqual(before);
  });
});

describe('quyền soạn câu hỏi của giáo viên', () => {
  it('được phân công là soạn được trong đúng khóa đó, Admin tắt được từng người', async () => {
    const flags = async () => [
      (await teacher.api.get(`/courses/${course.id}`)).body.data.canManageQuestions,
      (await teacher.api.get(`/lessons/${lesson.id}`)).body.data.canManageQuestions,
    ];
    expect(await flags()).toEqual([true, true]);
    expect((await allow(false)).body.data.canManageQuestions).toBe(false);
    expect(await flags()).toEqual([false, false]);
    expect((await allow(true, teacher)).status).toBe(403);
    expect((await create(BODIES.short, teacher)).status).toBe(403);
    const res = await allow(true);
    expect([res.status, res.body.data.canManageQuestions, res.body.data.teacher.id]).toEqual([200, true, teacher.id]);
    expect(await flags()).toEqual([true, true]);

    const { id } = (await create(BODIES.short, teacher)).body.data;
    const list = `/lessons/${lesson.id}/questions`;
    expect((await teacher.api.get(list)).body.data).toHaveLength(1);
    expect((await teacher.api.put(`${list}/order`, { questionIds: [id] })).status).toBe(200);
    expect((await teacher.api.patch(`/questions/${id}`, { points: 7 })).body.data.points).toBe(7);
    expect((await teacher.api.put(`/questions/${id}/image`).attach('file', PNG, 'a.png')).status).toBe(200);
    expect((await teacher.api.get(`/questions/${id}/image`)).status).toBe(200);
    expect((await teacher.api.delete(`/questions/${id}/image`)).status).toBe(204);

    const foreign = await createCourse();
    await assign(foreign, teacher);
    await admin.api.patch(`/courses/${foreign.id}/teachers/${teacher.id}`, { canManageQuestions: false });
    const foreignQuestion = await createQuestion(await createLesson(foreign));
    expect((await teacher.api.patch(`/questions/${foreignQuestion.id}`, { points: 7 })).status).toBe(403);
    expect((await teacher.api.delete(`/questions/${foreignQuestion.id}`)).status).toBe(403);

    await admin.api.patch(`/lessons/${lesson.id}`, { isActive: false });
    expect((await teacher.api.get(list)).status).toBe(403);
    await admin.api.patch(`/lessons/${lesson.id}`, { isActive: true });

    await allow(false);
    expect((await teacher.api.delete(`/questions/${id}`)).status).toBe(403);
    await allow(true);
    expect((await teacher.api.delete(`/questions/${id}`)).status).toBe(204);
    await admin.api.delete(`/courses/${course.id}/teachers/${teacher.id}`);
    expect((await allow(true)).status).toBe(404);
    await admin.api.post(`/courses/${course.id}/teachers`, { teacherId: teacher.id });
    expect(await flags()).toEqual([true, true]);
  });

  it('Admin luôn soạn được; học sinh không thấy cờ quyền', async () => {
    expect((await admin.api.get(`/lessons/${lesson.id}`)).body.data).toMatchObject({ canManageQuestions: true, quizQuestionCount: null });
    expect((await admin.api.get(`/courses/${course.id}`)).body.data).not.toHaveProperty('canManageQuestions');
    const view = (await student.api.get(`/lessons/${lesson.id}`)).body.data;
    for (const key of ['canManageQuestions', 'quizQuestionCount']) expect(view).not.toHaveProperty(key);
  });
});

describe('đề ngẫu nhiên', () => {
  let questions;
  const setCount = (quizQuestionCount) => admin.api.patch(`/lessons/${lesson.id}`, { quizQuestionCount });
  const ids = (items) => items.map(({ id }) => id);
  const answer = (issued) => answersFor(questions.filter(({ id }) => ids(issued).includes(id))).answers;
  beforeEach(async () => {
    questions = [];
    for (let position = 1; position <= 12; position += 1) questions.push(await createQuestion(lesson, position));
    await setCount(4);
  });

  it('số câu chỉ nhận 1-1000 hoặc null, chỉ Admin đặt', async () => {
    for (const value of [0, 1001, 1.5, '3']) expect((await setCount(value)).status).toBe(400);
    expect((await teacher.api.patch(`/lessons/${lesson.id}`, { quizQuestionCount: 2 })).status).toBe(403);
    expect((await setCount(null)).body.data.quizQuestionCount).toBeNull();
    expect(await quiz()).toHaveLength(12);
    await setCount(12);
    expect(await quiz()).toHaveLength(12);
    expect(await prisma.quizDraft.count({ where: { lessonId: lesson.id } })).toBe(0);
  });

  it('giữ nguyên khi tải lại, đổi sau khi nộp; mỗi học sinh một đề', async () => {
    const tabs = await Promise.all(Array.from({ length: 6 }, () => quiz()));
    const issued = tabs[0];
    expect(issued).toHaveLength(4);
    for (const tab of tabs) expect(ids(tab)).toEqual(ids(issued));
    const seen = new Set();
    for (let round = 0; round < 6; round += 1) {
      const current = await quiz();
      seen.add(ids(current).join());
      const res = await submit(answer(current));
      expect([res.status, res.body.data.totalCount]).toEqual([201, 4]);
    }
    expect(seen.size).toBeGreaterThan(1);
    expect(await prisma.quizDraft.count({ where: { lessonId: lesson.id } })).toBe(0);
  });

  it('chỉ nhận đúng bộ câu đã phát; nộp sai không mất đề', async () => {
    expect((await submit(answer(questions.slice(0, 4)))).status).toBe(422);
    const issued = await quiz();
    const others = questions.filter(({ id }) => !ids(issued).includes(id));
    for (const items of [questions, others.slice(0, 4), issued.slice(1)]) expect((await submit(answer(items))).status).toBe(422);
    expect(ids(await quiz())).toEqual(ids(issued));
    expect((await submit(answer(issued))).status).toBe(201);
  });

  it('hai lần nộp đồng thời chỉ một lần được nhận', async () => {
    const issued = await quiz();
    const results = await Promise.all(Array.from({ length: 5 }, () => submit(answer(issued))));
    expect(results.map(({ status }) => status).sort()).toEqual([201, 422, 422, 422, 422]);
  });

  it('câu trong đề bị ngừng dùng hoặc xóa thì đề cũ hết hiệu lực', async () => {
    for (const change of [(id) => admin.api.patch(`/questions/${id}`, { isActive: false }), (id) => admin.api.delete(`/questions/${id}`)]) {
      const issued = await quiz();
      await change(issued[0].id);
      expect((await submit(answer(issued))).status).toBe(422);
      const next = await quiz();
      expect(next).toHaveLength(4);
      expect(ids(next)).not.toContain(issued[0].id);
      expect((await submit(answer(next))).status).toBe(201);
    }
  });
});
