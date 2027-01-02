import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { invalidField } from '../../libraries/errors.js';

const SHORT_TEXT_MAX = 500;
const ESSAY_MAX = 5000;
const MAX_BLANKS = 10;
const BLANK = /_{3,}/g;
const invalidOptions = (message) => invalidField('options', message);

const COUNTS = {
  single_choice: [2, 6, 'Câu trắc nghiệm phải có từ 2 đến 6 lựa chọn.'],
  true_false: [2, 2, 'Câu đúng/sai phải có đúng 2 lựa chọn.'],
  multiple_choice: [2, 8, 'Câu nhiều đáp án phải có từ 2 đến 8 lựa chọn.'],
  short_answer: [1, 10, 'Câu trả lời ngắn phải có từ 1 đến 10 đáp án được chấp nhận.'],
  matching: [2, 8, 'Câu ghép nối phải có từ 2 đến 8 cặp.'],
  fill_blank: [1, MAX_BLANKS, `Câu điền vào chỗ trống phải có từ 1 đến ${MAX_BLANKS} ô trống.`],
  ordering: [3, 8, 'Câu sắp xếp phải có từ 3 đến 8 mục.'],
  true_false_group: [2, 8, 'Câu đúng/sai nhiều ý phải có từ 2 đến 8 ý.'],
  essay: [0, 0, 'Câu tự luận không có đáp án.'],
};

const isUnique = (values) => new Set(values).size === values.length;

const splitAccepted = (content) => content.split('|').map((part) => part.trim()).filter(Boolean);

function assertUniqueContent(options) {
  if (!isUnique(options.map(({ content }) => content))) throw invalidOptions('Các mục không được trùng nhau.');
}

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
  fill_blank(options, prompt) {
    if ((prompt.match(BLANK) ?? []).length !== options.length) {
      throw invalidOptions('Số đáp án phải bằng số ô trống (___) trong câu hỏi.');
    }
    const answers = options.map(({ content }) => splitAccepted(content));
    if (answers.some((accepted) => !accepted.length)) throw invalidOptions('Mỗi ô trống phải có ít nhất một đáp án.');
    if (answers.flat().some((answer) => answer.length > SHORT_TEXT_MAX)) {
      throw invalidOptions(`Đáp án của mỗi ô trống tối đa ${SHORT_TEXT_MAX} ký tự.`);
    }
  },
  ordering: assertUniqueContent,
  true_false_group: assertUniqueContent,
  essay() {},
};

export function assertValidOptions({ type, prompt, options }) {
  const [min, max, message] = COUNTS[type];
  if (options.length < min || options.length > max) throw invalidOptions(message);
  RULES[type](options, prompt);
}

const ALL_CORRECT = ['short_answer', 'fill_blank', 'ordering'];

export const toOptionRows = (type, options) =>
  options.map(({ content, isCorrect, matchContent }, index) => ({
    content,
    position: index + 1,
    isCorrect: ALL_CORRECT.includes(type) || (type !== 'matching' && Boolean(isCorrect)),
    ...(type === 'matching' && { matchContent, matchId: randomUUID() }),
  }));

const optionId = z.string().toLowerCase();
const shortText = z.string().trim().min(1).max(SHORT_TEXT_MAX);
const RESPONSES = {
  single_choice: z.object({ optionId }),
  true_false: z.object({ optionId }),
  multiple_choice: z.object({ optionIds: z.array(optionId).min(1) }),
  short_answer: z.object({ text: shortText }),
  matching: z.object({ pairs: z.array(z.object({ optionId, matchId: optionId })) }),
  fill_blank: z.object({ blanks: z.array(z.object({ optionId, text: shortText })) }),
  ordering: z.object({ optionIds: z.array(optionId) }),
  true_false_group: z.object({ statements: z.array(z.object({ optionId, isTrue: z.boolean() })) }),
  essay: z.object({ text: z.string().trim().min(1).max(ESSAY_MAX) }),
};

const isSameSet = (values, expected) =>
  isUnique(values) && values.length === expected.length && values.every((value) => expected.includes(value));

const normalizeText = (value) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

const isAccepted = (accepted, text) => accepted.some((answer) => normalizeText(answer) === normalizeText(text));
const idsOf = (options) => options.map(({ id }) => id);
const coversAll = (items, options) => isSameSet(items.map((item) => item.optionId), idsOf(options));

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
    return { response, isCorrect: isAccepted(options.map(({ content }) => content), response.text) };
  },
  matching({ options }, response) {
    const selected = new Map(response.pairs.map((pair) => [pair.optionId, pair.matchId]));
    const isComplete =
      response.pairs.length === options.length &&
      isSameSet([...selected.keys()], options.map(({ id }) => id)) &&
      isSameSet([...selected.values()], options.map(({ matchId }) => matchId));
    return isComplete && { response, isCorrect: options.every(({ id, matchId }) => selected.get(id) === matchId) };
  },
  fill_blank({ options }, response) {
    if (!coversAll(response.blanks, options)) return null;
    const textOf = new Map(response.blanks.map((blank) => [blank.optionId, blank.text]));
    return { response, isCorrect: options.every(({ id, content }) => isAccepted(splitAccepted(content), textOf.get(id))) };
  },
  ordering({ options }, response) {
    const ids = idsOf(options);
    return isSameSet(response.optionIds, ids) && { response, isCorrect: ids.every((id, index) => response.optionIds[index] === id) };
  },
  true_false_group({ options }, response) {
    if (!coversAll(response.statements, options)) return null;
    const valueOf = new Map(response.statements.map((statement) => [statement.optionId, statement.isTrue]));
    return { response, isCorrect: options.every(({ id, isCorrect }) => valueOf.get(id) === isCorrect) };
  },
  essay: (question, response) => ({ response, isCorrect: null }),
};

// isCorrect là null khi câu phải chấm tay. Trả null khi câu trả lời sai dạng, thiếu hoặc không thuộc câu hỏi.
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
  if (type === 'fill_blank') return { blanks: options.map(({ id, content }) => ({ optionId: id, accepted: splitAccepted(content) })) };
  if (type === 'ordering') return { items: options.map(({ id, content }) => ({ id, content })) };
  if (type === 'true_false_group') {
    return { statements: options.map(({ id, content, isCorrect }) => ({ optionId: id, content, isTrue: isCorrect })) };
  }
  if (type === 'essay') return {};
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

const findByOption = (items, id) => items.find((item) => item.optionId === id);

const DETAILS = {
  fill_blank: ({ blanks }, response) => ({
    blanks: blanks.map(({ optionId: id, accepted }) => {
      const selected = findByOption(response.blanks, id).text;
      return { selected, accepted, isCorrect: isAccepted(accepted, selected) };
    }),
  }),
  ordering: ({ items }, response) => ({
    ordering: items.map(({ content }, index) => ({
      selected: items.find(({ id }) => id === response.optionIds[index]).content,
      correct: content,
    })),
  }),
  true_false_group: ({ statements }, response) => ({
    statements: statements.map(({ optionId: id, content, isTrue }) => ({
      content,
      selected: findByOption(response.statements, id).isTrue,
      correct: isTrue,
    })),
  }),
};

const toList = (id) => (id ? [id] : []);

// Lượt nộp trước khi có nhiều dạng câu hỏi chỉ lưu correctOptionId, không có giải thích và ảnh.
export function toAttemptAnswer({ position, questionSnapshot: snapshot, selectedOptionId, response, isCorrect, earnedPoints, feedback, gradedAt }) {
  const pairs = snapshot.pairs ?? [];
  const selectedMatchOf = (id) => response?.pairs?.find((pair) => pair.optionId === id)?.matchId;
  return {
    position,
    type: snapshot.type,
    prompt: snapshot.prompt,
    explanation: snapshot.explanation ?? '',
    hasImage: Boolean(snapshot.imageKey),
    points: snapshot.points,
    isCorrect,
    earnedPoints: snapshot.type === 'essay' ? earnedPoints : isCorrect ? snapshot.points : 0,
    feedback,
    gradedAt,
    options: snapshot.options ?? [],
    selectedOptionIds: snapshot.type === 'ordering' ? [] : (response?.optionIds ?? toList(selectedOptionId)),
    correctOptionIds: snapshot.correctOptionIds ?? toList(snapshot.correctOptionId),
    text: response?.text ?? null,
    acceptedAnswers: snapshot.acceptedAnswers ?? [],
    pairs: pairs.map(({ optionId: id, content, matchContent }) => ({
      content,
      selected: pairs.find((pair) => pair.matchId === selectedMatchOf(id)).matchContent,
      correct: matchContent,
    })),
    ...DETAILS[snapshot.type]?.(snapshot, response),
  };
}
