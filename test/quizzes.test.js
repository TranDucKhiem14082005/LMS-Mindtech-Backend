import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  answersFor, assign, createCourse, createLesson, createQuestion, createUser, enroll, opened, prisma, progressOf, resetDatabaseHooks,
} from './helpers/api.js';

resetDatabaseHooks();
let admin, course, lesson, student;
beforeAll(async () => {
  admin = await createUser('admin');
});
beforeEach(async () => {
  course = await createCourse();
  lesson = await createLesson(course, 1, opened);
  student = await createUser('student');
  await enroll(course, student);
});

const options = (count, correct = [0]) =>
  Array.from({ length: count }, (_, index) => ({ content: `Lựa chọn ${index}`, isCorrect: correct.includes(index) }));
const single = (data = {}) => ({ type: 'single_choice', prompt: 'Hỏi?', points: 2, options: options(3), ...data });
const view = (user = student) => user.api.get(`/lessons/${lesson.id}`);
const submit = (body, user = student) => user.api.post(`/lessons/${lesson.id}/attempts`, body);

describe('soạn câu hỏi', () => {
  it('tạo hai dạng câu hỏi, chặn đáp án và điểm không hợp lệ', async () => {
    const path = `/lessons/${lesson.id}/questions`;
    const res = await admin.api.post(path, single());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ lessonId: lesson.id, position: 1, isActive: true, points: 2 });
    expect(res.body.data.options.map((option) => [option.position, option.isCorrect])).toEqual([[1, true], [2, false], [3, false]]);
    expect((await admin.api.post(path, single({ type: 'true_false', options: options(2) }))).body.data.position).toBe(2);

    const invalid = [
      { options: options(3, []) },
      { options: options(3, [0, 1]) },
      { options: options(1) },
      { options: options(7) },
      { options: undefined },
      { type: 'true_false', options: options(3) },
      { type: 'multiple' },
      { points: 0 },
      { points: 101 },
      { points: 1.5 },
      { prompt: ' ' },
      { options: [{ content: '', isCorrect: true }, { content: 'b', isCorrect: false }] },
    ];
    for (const change of invalid) expect([change, (await admin.api.post(path, single(change))).status]).toEqual([change, 400]);
    expect((await admin.api.get(path)).body.data).toHaveLength(2);
  });

  it('sửa từng phần vẫn phải còn đáp án hợp lệ', async () => {
    const { id } = (await admin.api.post(`/lessons/${lesson.id}/questions`, single())).body.data;
    expect((await admin.api.patch(`/questions/${id}`, { options: options(3, []) })).status).toBe(400);
    expect((await admin.api.patch(`/questions/${id}`, { type: 'true_false' })).status).toBe(400);
    const res = await admin.api.patch(`/questions/${id}`, { type: 'true_false', options: options(2, [1]), isActive: false });
    expect(res.body.data).toMatchObject({ type: 'true_false', isActive: false, prompt: 'Hỏi?' });
    expect(res.body.data.options.map((option) => option.isCorrect)).toEqual([false, true]);
  });

  it('thêm, sắp xếp và xóa đồng thời giữ vị trí liên tục', async () => {
    const path = `/lessons/${lesson.id}/questions`;
    const created = await Promise.all(Array.from({ length: 6 }, () => admin.api.post(path, single())));
    const ids = created.map((res) => res.body.data.id);
    const reversed = [...ids].reverse();
    const reordered = await admin.api.put(`${path}/order`, { questionIds: reversed });
    expect(reordered.body.data.map((item) => item.id)).toEqual(reversed);
    expect((await admin.api.put(`${path}/order`, { questionIds: ids.slice(1) })).status).toBe(400);
    const results = await Promise.all([
      admin.api.delete(`/questions/${ids[2]}`),
      admin.api.delete(`/questions/${ids[2]}`),
      admin.api.delete(`/questions/${ids[4]}`),
      admin.api.post(path, single()),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 204, 204, 404]);
    expect((await admin.api.get(path)).body.data.map((item) => item.position)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('làm bài', () => {
  it('đề không chứa đáp án đúng và chỉ gồm câu đang dùng', async () => {
    await createQuestion(lesson, 1);
    await createQuestion(lesson, 2, { isActive: false });
    const res = await student.api.get(`/lessons/${lesson.id}/quiz`);
    expect(res.body.data).toMatchObject({ lessonId: lesson.id, lessonTitle: lesson.title });
    expect(res.body.data.questions).toHaveLength(1);
    expect(Object.keys(res.body.data.questions[0]).sort()).toEqual(['hasImage', 'id', 'matches', 'options', 'points', 'prompt', 'type']);
    expect(JSON.stringify(res.body)).not.toMatch(/correct/i);
    expect((await view()).text).not.toMatch(/correct/i);
  });

  it('chấm ở Backend, mỗi lần nộp là một lượt riêng', async () => {
    const questions = [await createQuestion(lesson, 1, { points: 3 }), await createQuestion(lesson, 2)];
    await view();
    const first = await submit(answersFor(questions, 1));
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ score: 3, maxScore: 4, correctCount: 1, totalCount: 2, lessonId: lesson.id, lessonCompleted: true });
    expect(first.body.data.answers.map((answer) => [answer.isCorrect, answer.points])).toEqual([[true, 3], [false, 1]]);
    expect(first.body.data.answers[1]).toMatchObject({
      selectedOptionIds: [questions[1].options[1].id], correctOptionIds: [questions[1].options[0].id],
    });
    const second = await submit(answersFor(questions));
    const history = await student.api.get(`/lessons/${lesson.id}/attempts`);
    expect(history.body.data.map((attempt) => [attempt.id, attempt.score])).toEqual([[second.body.data.id, 4], [first.body.data.id, 3]]);
    expect((await student.api.get(`/attempts/${first.body.data.id}`)).body.data).toEqual(first.body.data);
  });

  it('thiếu, thừa, trùng câu hoặc đáp án của câu khác trả 422 và không lưu lượt nào', async () => {
    const [a, b] = [await createQuestion(lesson, 1), await createQuestion(lesson, 2)];
    const inactive = await createQuestion(lesson, 3, { isActive: false });
    await view();
    const right = (question) => ({ questionId: question.id, optionId: question.options[0].id });
    const invalid = [
      [], [right(a)], [right(a), right(a)], [right(a), right(b), right(inactive)], [right(a), right(inactive)],
      [right(a), { questionId: b.id, optionId: a.options[0].id }], [right(a), { questionId: 'x', optionId: 'y' }],
      [right(a), { questionId: b.id }], [right(a), null], [right(a), 'x'],
    ];
    for (const answers of invalid) {
      const res = await submit({ answers });
      expect([res.status, res.body.error.code]).toEqual([422, 'QUIZ_INCOMPLETE']);
    }
    expect((await submit({})).status).toBe(400);
    expect(await prisma.quizAttempt.count({ where: { lessonId: lesson.id } })).toBe(0);
    expect((await progressOf(lesson, student)).completedAt).toBeNull();
  });

  it('chưa xem bài trả 409, bài chưa mở trả 403, bài không có câu hỏi trả 422', async () => {
    const question = await createQuestion(lesson);
    const early = await submit(answersFor([question]));
    expect([early.status, early.body.error.code]).toEqual([409, 'LESSON_NOT_VIEWED']);

    const closed = await createLesson(course, 2);
    const res = await student.api.post(`/lessons/${closed.id}/attempts`, answersFor([await createQuestion(closed)]));
    expect([res.status, res.body.error.code]).toEqual([403, 'LESSON_NOT_OPEN']);

    const empty = await createLesson(course, 3, opened);
    await student.api.get(`/lessons/${empty.id}`);
    expect((await student.api.get(`/lessons/${empty.id}/quiz`)).body.data.questions).toEqual([]);
    expect((await student.api.post(`/lessons/${empty.id}/attempts`, { answers: [] })).status).toBe(422);
  });

  it('sửa hoặc xóa câu hỏi không làm đổi lịch sử', async () => {
    const [a, b] = [await createQuestion(lesson, 1), await createQuestion(lesson, 2)];
    await view();
    const before = (await submit(answersFor([a, b], 1))).body.data;
    await admin.api.patch(`/questions/${a.id}`, { prompt: 'Đã sửa', points: 50, options: options(4, [3]) });
    expect((await admin.api.delete(`/questions/${b.id}`)).status).toBe(204);
    expect((await student.api.get(`/attempts/${before.id}`)).body.data).toEqual(before);
  });

  it('lượt làm chỉ xem được bởi chủ lượt còn quyền, giáo viên của khóa và Admin', async () => {
    const question = await createQuestion(lesson);
    await view();
    const { id } = (await submit(answersFor([question]))).body.data;
    const [classmate, teacher, outsider] = [await createUser('student'), await createUser('teacher'), await createUser('teacher')];
    await enroll(course, classmate);
    await assign(course, teacher);
    const status = async (user, path) => (await user.api.get(path)).status;
    const attempts = `/lessons/${lesson.id}/attempts`;
    expect([await status(teacher, `/attempts/${id}`), await status(admin, `/attempts/${id}`)]).toEqual([200, 200]);
    expect([await status(classmate, `/attempts/${id}`), await status(outsider, `/attempts/${id}`)]).toEqual([403, 403]);
    expect(await status(classmate, `${attempts}?studentId=${student.id}`)).toBe(403);
    expect(await status(teacher, attempts)).toBe(400);
    expect((await teacher.api.get(`${attempts}?studentId=${student.id}`)).body.data).toHaveLength(1);
    expect(await status(outsider, `${attempts}?studentId=${student.id}`)).toBe(403);
    expect(await status(teacher, `${attempts}?studentId=${outsider.id}`)).toBe(404);

    await prisma.enrollment.updateMany({ where: { studentId: student.id }, data: { status: 'revoked' } });
    expect(await status(student, `/attempts/${id}`)).toBe(403);
    expect(await status(teacher, `/attempts/${id}`)).toBe(403);
    expect(await status(admin, `/attempts/${id}`)).toBe(200);
  });

  it('30 học sinh nộp bài cùng lúc trong khi Admin sửa câu hỏi: mọi lượt đều nhất quán', async () => {
    const question = await createQuestion(lesson, 1, { points: 2 });
    const students = await Promise.all(Array.from({ length: 30 }, () => createUser('student')));
    await Promise.all(students.map((user) => enroll(course, user)));
    await Promise.all(students.map((user) => view(user)));
    const [edit, ...results] = await Promise.all([
      admin.api.patch(`/questions/${question.id}`, { points: 9, options: options(2, [1]) }),
      ...students.map((user) => submit(answersFor([question]), user)),
    ]);
    expect(edit.status).toBe(200);
    expect(results.every((res) => [201, 422].includes(res.status))).toBe(true);
    for (const res of results.filter((item) => item.status === 201)) {
      expect(res.body.data).toMatchObject({ score: 2, maxScore: 2, correctCount: 1 });
    }
  });
});

describe('ghi nhận hoàn thành', () => {
  const statusOf = async (user = student) =>
    (await user.api.get(`/courses/${course.id}/lessons`)).body.data.find((item) => item.id === lesson.id).status;
  const setOnView = (value) => admin.api.patch(`/lessons/${lesson.id}`, { completeOnView: value });

  it('có câu hỏi: xem không đủ, nộp lần đầu là hoàn thành dù sai hết, không mở bài tiếp theo', async () => {
    const next = await createLesson(course, 2);
    const question = await createQuestion(lesson);
    await setOnView(true);
    await view();
    expect(await statusOf()).toBe('open');
    const wrong = await submit(answersFor([question], 0));
    expect([wrong.body.data.score, wrong.body.data.lessonCompleted]).toEqual([0, true]);
    expect(await statusOf()).toBe('completed');
    const { completedAt } = await progressOf(lesson, student);
    await submit(answersFor([question]));
    expect((await progressOf(lesson, student)).completedAt).toEqual(completedAt);
    expect((await prisma.lesson.findUnique({ where: { id: next.id } })).openedAt).toBeNull();
    expect((await student.api.get(`/lessons/${next.id}`)).status).toBe(403);
  });

  it('không có câu hỏi, đã bật tùy chọn: xem là hoàn thành', async () => {
    await setOnView(true);
    expect((await view()).body.data).toMatchObject({ status: 'completed', completedAt: expect.any(String) });
  });

  it('không có câu hỏi, không bật: không hoàn thành; bật sau áp dụng cho người đã xem', async () => {
    const other = await createUser('student');
    await enroll(course, other);
    await view();
    const { firstViewedAt } = await progressOf(lesson, student);
    await view();
    expect(await statusOf()).toBe('open');
    await setOnView(true);
    expect([await statusOf(), await statusOf(other)]).toEqual(['completed', 'open']);
    expect((await progressOf(lesson, student)).firstViewedAt).toEqual(firstViewedAt);
    await setOnView(false);
    expect(await statusOf()).toBe('completed');
  });

  it('xóa hoặc ngừng câu hỏi cuối cùng thì áp dụng tùy chọn cho người đã xem', async () => {
    const [a, b] = [await createQuestion(lesson, 1), await createQuestion(lesson, 2)];
    await setOnView(true);
    await view();
    await admin.api.delete(`/questions/${a.id}`);
    expect(await statusOf()).toBe('open');
    await admin.api.patch(`/questions/${b.id}`, { isActive: false });
    expect(await statusOf()).toBe('completed');
    await admin.api.patch(`/questions/${b.id}`, { isActive: true });
    expect(await statusOf()).toBe('completed');
  });

  it('xem bài đúng lúc Admin bật tùy chọn: không sót học sinh nào', async () => {
    const students = await Promise.all(Array.from({ length: 15 }, () => createUser('student')));
    await Promise.all(students.map((user) => enroll(course, user)));
    await Promise.all([...students.map((user) => view(user)), setOnView(true)]);
    expect(await prisma.lessonProgress.count({ where: { lessonId: lesson.id, completedAt: null } })).toBe(0);
    expect(await prisma.lessonProgress.count({ where: { lessonId: lesson.id } })).toBe(15);
  });

  it('chỉ ghi lần xem của học sinh', async () => {
    const teacher = await createUser('teacher');
    await assign(course, teacher);
    await Promise.all([view(teacher), view(admin)]);
    expect(await prisma.lessonProgress.count({ where: { lessonId: lesson.id } })).toBe(0);
  });
});
