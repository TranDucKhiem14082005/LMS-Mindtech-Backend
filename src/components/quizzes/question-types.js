import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { invalidField } from '../../libraries/errors.js';

const SHORT_TEXT_MAX = 500;
const invalidOptions = (message) => invalidField('options', message);

const COUNTS = {
  single_choice: [2, 6, 'Câu trắc nghiệm phải có từ 2 đến 6 lựa chọn.'],
  true_false: [2, 2, 'Câu đúng/sai phải có đúng 2 lựa chọn.'],
  multiple_choice: [2, 8, 'Câu nhiều đáp án phải có từ 2 đến 8 lựa chọn.'],
  short_answer: [1, 10, 'Câu trả lời ngắn phải có từ 1 đến 10 đáp án được chấp nhận.'],
  matching: [2, 8, 'Câu ghép nối phải có từ 2 đến 8 cặp.'],
};

const isUnique = (values) => new Set(values).size === values.length;

function assertOneCorrect(options) {
  if (options.filter((option) => option.isCorrect).length !== 1) {
    throw invalidOptions('Phải chọn đúng một đáp án đúng.');
  }
}

const RULES = {
  single_choice: assertOneCorrect,
  true_false: assertOneCorrect,
  multiple_choice(options) {
    if (options.filter((option) => option.isCorrect).length < 2) throw invalidOptions('Phải chọn ít nhất hai đáp án đúng.');
  },
  short_answer(options) {
    if (options.some((option) => option.isCorrect === false)) {
      throw invalidOptions('Mọi đáp án của câu trả lời ngắn đều phải là đáp án đúng.');
    }
    if (options.some((option) => option.content.length > SHORT_TEXT_MAX)) {
      throw invalidOptions(`Đáp án của câu trả lời ngắn tối đa ${SHORT_TEXT_MAX} ký tự.`);
    }
  },
  matching(options) {
    if (options.some((option) => !option.matchContent)) throw invalidOptions('Mỗi cặp phải có đủ hai vế.');
    if (!isUnique(options.map((option) => option.content)) || !isUnique(options.map((option) => option.matchContent))) {
      throw invalidOptions('Các vế trong câu ghép nối không được trùng nhau.');
    }
  },
};

export function assertValidOptions(type, options) {
  const [min, max, message] = COUNTS[type];
  if (options.length < min || options.length > max) throw invalidOptions(message);
  RULES[type](options);
}

export const toOptionRows = (type, options) =>
  options.map(({ content, isCorrect, matchContent }, index) => ({
    content,
    position: index + 1,
    isCorrect: type === 'short_answer' || (type !== 'matching' && Boolean(isCorrect)),
    ...(type === 'matching' && { matchContent, matchId: randomUUID() }),
  }));

const optionId = z.string().toLowerCase();
const RESPONSES = {
  single_choice: z.object({ optionId }),
  true_false: z.object({ optionId }),
  multiple_choice: z.object({ optionIds: z.array(optionId).min(1) }),
  short_answer: z.object({ text: z.string().trim().min(1).max(SHORT_TEXT_MAX) }),
  matching: z.object({ pairs: z.array(z.object({ optionId, matchId: optionId })) }),
};

const isSameSet = (values, expected) =>
  isUnique(values) && values.length === expected.length && values.every((value) => expected.includes(value));

const normalizeText = (value) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

const correctIds = (options) => options.filter((option) => option.isCorrect).map(({ id }) => id);

function gradeSingle({ options }, response) {
  const option = options.find(({ id }) => id === response.optionId);
  return option && { selectedOptionId: option.id, isCorrect: option.isCorrect };
}

const GRADERS = {
  single_choice: gradeSingle,
  true_false: gradeSingle,
  multiple_choice({ options }, response) {
    const { optionIds } = response;
    if (!isUnique(optionIds) || !optionIds.every((id) => options.some((option) => option.id === id))) return null;
    return { response, isCorrect: isSameSet(optionIds, correctIds(options)) };
  },
  short_answer({ options }, response) {
    const text = normalizeText(response.text);
    return { response, isCorrect: options.some(({ content }) => normalizeText(content) === text) };
  },
  matching({ options }, response) {
    const selected = new Map(response.pairs.map((pair) => [pair.optionId, pair.matchId]));
    const isComplete =
      response.pairs.length === options.length &&
      isSameSet([...selected.keys()], options.map(({ id }) => id)) &&
      isSameSet([...selected.values()], options.map(({ matchId }) => matchId));
    return isComplete && { response, isCorrect: options.every(({ id, matchId }) => selected.get(id) === matchId) };
  },
};

// Trả null khi câu trả lời sai dạng, thiếu hoặc không thuộc câu hỏi.
export function gradeAnswer(question, answer) {
  const { success, data } = RESPONSES[question.type].safeParse(answer);
  return (success && GRADERS[question.type](question, data)) || null;
}

function snapshotOptions({ type, options }) {
  if (type === 'short_answer') return { acceptedAnswers: options.map(({ content }) => content) };
  if (type === 'matching') {
    return {
      pairs: options.map(({ id, content, matchId, matchContent }) => ({ optionId: id, content, matchId, matchContent })),
    };
  }
  return { options: options.map(({ id, content }) => ({ id, content })), correctOptionIds: correctIds(options) };
}

export const toSnapshot = (question) => ({
  type: question.type,
  prompt: question.prompt,
  explanation: question.explanation,
  imageKey: question.imageKey,
  points: question.points,
  ...snapshotOptions(question),
});

const toList = (id) => (id ? [id] : []);

// Lượt nộp trước khi có nhiều dạng câu hỏi chỉ lưu correctOptionId, không có giải thích và ảnh.
export function toAttemptAnswer({ position, questionSnapshot: snapshot, selectedOptionId, response, isCorrect }) {
  const pairs = snapshot.pairs ?? [];
  const selectedMatchOf = (id) => response?.pairs.find((pair) => pair.optionId === id)?.matchId;
  return {
    position,
    type: snapshot.type,
    prompt: snapshot.prompt,
    explanation: snapshot.explanation ?? '',
    hasImage: Boolean(snapshot.imageKey),
    points: snapshot.points,
    isCorrect,
    options: snapshot.options ?? [],
    selectedOptionIds: response?.optionIds ?? toList(selectedOptionId),
    correctOptionIds: snapshot.correctOptionIds ?? toList(snapshot.correctOptionId),
    text: response?.text ?? null,
    acceptedAnswers: snapshot.acceptedAnswers ?? [],
    pairs: pairs.map(({ optionId: id, content, matchContent }) => ({
      content,
      selected: pairs.find((pair) => pair.matchId === selectedMatchOf(id)).matchContent,
      correct: matchContent,
    })),
  };
}
