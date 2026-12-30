import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { crc32, deflateSync } from 'node:zlib';
import { config } from '../src/config/index.js';

// Tạo dữ liệu thử qua API, đăng nhập bằng đúng vai trò. Chỉ chạy với server trên máy này.
const API = `${process.env.DEMO_API_URL ?? `http://localhost:${config.port}`}/api/v1`;
const ADMIN = process.env.DEMO_ADMIN_USER ?? 'admin';
const PASSWORD = process.env.SEED_PASSWORD;
const STUDENTS = 120;
const TEACHERS = 12;
const PARALLEL = 10;
const LOCAL = new Set(['localhost', '127.0.0.1']);

const source = JSON.parse(await readFile(new URL('../data/demo-data.json', import.meta.url), 'utf8'));
const NOTE = source.note;
const failures = [];
const counts = {};

let seed = 2027;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const int = (min, max) => min + Math.floor(random() * (max - min + 1));
const shuffle = (items) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = int(0, i);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const pad = (number, length = 3) => String(number).padStart(length, '0');
const add = (name, amount = 1) => {
  counts[name] = (counts[name] ?? 0) + amount;
};

async function each(items, work) {
  const queue = [...items.entries()];
  const results = [];
  const run = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) results[next[0]] = await work(next[1], next[0]);
  };
  await Promise.all(Array.from({ length: PARALLEL }, run));
  return results;
}

// Server dev có thể đang khởi động lại; chỉ gửi lại khi chưa kết nối được để không ghi hai lần.
async function request(url, options, attempt = 1) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (error.cause?.code !== 'ECONNREFUSED' || attempt === 10) throw new Error(`Mất kết nối tới server khi gọi ${url}`, { cause: error });
    await setTimeout(1000);
    return request(url, options, attempt + 1);
  }
}

function client(cookie = '') {
  const send = async (method, path, body, expected = [200, 201, 204]) => {
    const isForm = body instanceof FormData;
    const response = await request(API + path, {
      method,
      headers: { Origin: config.appOrigins[0], Cookie: cookie, ...(body && !isForm && { 'Content-Type': 'application/json' }) },
      body: isForm ? body : body && JSON.stringify(body),
    });
    const text = await response.text();
    if (!expected.includes(response.status)) {
      failures.push(`${method} ${path} -> ${response.status} ${text.slice(0, 300)}`);
      return null;
    }
    const payload = text ? JSON.parse(text) : {};
    const next = response.headers.getSetCookie().map((item) => item.split(';')[0]).join('; ');
    return { status: response.status, data: payload.data, meta: payload.meta, cookie: next };
  };
  return {
    get: (path) => send('GET', path),
    post: (path, body, expected) => send('POST', path, body, expected),
    patch: (path, body) => send('PATCH', path, body),
    put: (path, body) => send('PUT', path, body),
  };
}

async function login(identifier) {
  const response = await client().post('/auth/login', { identifier, password: PASSWORD });
  return response && client(response.cookie);
}

function png(width, height, [red, green, blue]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const light = 0.6 + (0.4 * (x + y)) / (width + height);
      pixels.set([red * light, green * light, blue * light], y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 420 300]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 49>>stream
BT /F1 24 Tf 60 150 Td (MindTech - Tai lieu) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`;
const COLORS = [[23, 70, 162], [255, 183, 43], [22, 140, 110], [190, 70, 90], [110, 80, 170], [30, 130, 190]];
const file = (name, type, content) => {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
};
const image = (name, width, height, index) => file(name, 'image/png', png(width, height, COLORS[index % COLORS.length]));

const nameOf = (index) =>
  [
    source.lastNames[(index * 7) % source.lastNames.length],
    source.middleNames[(index * 5) % source.middleNames.length],
    source.firstNames[(index * 11) % source.firstNames.length],
  ].join(' ');

async function createPeople(admin) {
  const create = async (role, prefix, total) => {
    const people = await each(Array.from({ length: total }, (_, index) => index), async (index) => {
      const username = `demo.${prefix}${pad(index + 1)}`;
      const body = {
        fullName: nameOf(index + (role === 'teacher' ? 500 : 0)),
        username,
        password: PASSWORD,
        role,
        ...(index % 3 === 0 && { email: `${username}@example.com` }),
        ...(index % 2 === 0 && { phone: `0900000${pad(index)}` }),
      };
      const created = await admin.post('/users', body);
      if (created && index % 6 === 0) await admin.put(`/users/${created.data.id}/avatar`, image('avatar.png', 96, 96, index));
      return created && { ...created.data, username };
    });
    add(role === 'teacher' ? 'giáo viên' : 'học sinh', people.filter(Boolean).length);
    return people.filter(Boolean);
  };
  return { teachers: await create('teacher', 'gv', TEACHERS), students: await create('student', 'hs', STUDENTS) };
}

// Tài khoản mẫu của lệnh seed cũng được thêm vào khóa thử để đăng nhập là thấy dữ liệu.
async function findSample(admin, username, role) {
  const { data } = await admin.get(`/users?role=${role}&q=${username}&pageSize=100`);
  const user = data.find((item) => item.username === username && item.status === 'active');
  return user ? [user] : [];
}

// Người dùng tự đăng ký tài khoản; API chỉ cho 5 lần trong 10 phút.
async function registerStudents() {
  for (let index = 1; index <= 3; index += 1) {
    const body = { fullName: nameOf(index + 700), username: `demo.tk${pad(index)}`, password: PASSWORD };
    const created = await client().post('/auth/register', body, [201, 429]);
    if (created?.status === 201) add('tài khoản tự đăng ký');
  }
}

const lessonContent = (title, index) => `## Mục tiêu

- Hiểu nội dung chính của bài **${title}**.
- Tự làm lại được ví dụ trong bài.

## Các bước

1. Xem ví dụ của thầy cô.
2. Làm theo từng bước.
3. Thử thay đổi một chi tiết và quan sát kết quả.

| Việc | Thời gian |
|---|---|
| Xem ví dụ | ${10 + index} phút |
| Thực hành | 30 phút |

> Nội dung này là dữ liệu thử, không phải giáo án của MindTech.`;

const toQuestion = ({ type, options, ...question }) => ({
  ...question,
  type,
  options: options.map(([content, second]) => (type === 'matching' ? { content, matchContent: second } : { content, isCorrect: second === true })),
});

async function createLessons(admin, course, item) {
  const lessons = [];
  for (const [index, title] of item.lessons.entries()) {
    const isLast = index === item.lessons.length - 1;
    const created = await admin.post(`/courses/${course.id}/lessons`, {
      title,
      content: lessonContent(title, index),
      practiceGuide: index % 2 ? '1. Làm sản phẩm theo ví dụ.\n2. Chụp ảnh sản phẩm để khoe với cả lớp.' : '',
      completeOnView: isLast,
    });
    if (created) lessons.push({ ...created.data, isLast });
  }
  add('bài học', lessons.length);
  await each(lessons, async (lesson, index) => {
    await admin.post(`/lessons/${lesson.id}/assets`, image(`hinh-minh-hoa-${index + 1}.png`, 640, 360, index));
    if (index % 2 === 0) await admin.post(`/lessons/${lesson.id}/assets`, file(`tai-lieu-${index + 1}.pdf`, 'application/pdf', PDF));
    if (index % 3 === 0) {
      await admin.post(`/lessons/${lesson.id}/assets`, { type: 'video_link', name: 'Video hướng dẫn', externalUrl: 'https://vimeo.com/76979871' });
    }
    // Bài cuối không có câu hỏi, hoàn thành khi đã xem.
    if (lesson.isLast) return;
    const total = 4 + (index % 5);
    for (let turn = 0; turn < total; turn += 1) {
      const question = source.questions[(index * 5 + turn) % source.questions.length];
      const saved = await admin.post(`/lessons/${lesson.id}/questions`, toQuestion(question));
      if (saved && turn === 1) await admin.put(`/questions/${saved.data.id}/image`, image('cau-hoi.png', 480, 240, index));
      add('câu hỏi');
    }
    if (total > 6) await admin.patch(`/lessons/${lesson.id}`, { quizQuestionCount: 5 });
  });
  return lessons;
}

async function createCourses(admin) {
  const program = await admin.post('/programs', { name: NOTE, description: 'Khóa dùng để kiểm tra hệ thống, không phải chương trình dạy của MindTech.' });
  const ids = {};
  const courses = [];
  for (const [index, item] of source.courses.entries()) {
    const created = await admin.post('/courses', {
      code: `DEMO-${item.key}`,
      name: item.name,
      programId: program.data.id,
      level: item.level,
      gradeFrom: item.gradeFrom,
      gradeTo: item.gradeTo,
      previousId: ids[item.previous] ?? null,
      description: item.description,
      objectives: '- Hoàn thành một sản phẩm.\n- Tự tin trình bày trước lớp.',
      audience: 'Học sinh dùng để kiểm tra hệ thống.',
      overview: `${item.lessons.length} bài học.`,
      status: item.status === 'draft' ? 'draft' : 'active',
    });
    ids[item.key] = created.data.id;
    if (index % 2 === 0) await admin.put(`/courses/${created.data.id}/thumbnail`, image('khoa-hoc.png', 800, 450, index));
    courses.push({ ...created.data, item, lessons: await createLessons(admin, created.data, item) });
  }
  add('khóa thử', courses.length);
  return courses;
}

// Khóa thật chỉ thêm lớp và học sinh, không thêm bài học.
async function loadCourses(admin) {
  const { data } = await admin.get('/courses?status=active&pageSize=100');
  const real = data.filter(({ code }) => !code.startsWith('DEMO-'));
  return each(real, async (course) => ({ ...course, item: { classes: course.lessonCount ? 3 : 1 + (course.position % 2) }, lessons: (await admin.get(`/courses/${course.id}/lessons`)).data }));
}

const SAMPLE_COURSES = new Set(['SCRATCH', 'PYTHON']);
const SHAPES = [
  { status: 'active', start: -75, end: 30, opened: 0.75 },
  { status: 'active', start: -30, end: 75, opened: 0.4 },
  { status: 'finished', start: -200, end: -60, opened: 1 },
  { status: 'upcoming', start: 14, end: 120, opened: 0 },
  { status: 'active', start: -7, end: null, opened: 0, noTeacher: true },
];

// "T7 sáng" thành thứ 7, 8:30-10:00.
const DAY_PARTS = {
  sáng: { startTime: '08:30', endTime: '10:00' },
  chiều: { startTime: '14:30', endTime: '16:00' },
  tối: { startTime: '18:00', endTime: '19:30' },
};
const toSlot = (text) => {
  const [weekday, part] = text.split(' ');
  return { weekday: weekday === 'CN' ? 7 : Number(weekday.slice(1)) - 1, ...DAY_PARTS[part] };
};

async function createClasses(admin, courses, teachers, sampleTeachers) {
  let turn = 0;
  const assign = (course, index) => (sampleTeachers.length && index === 0 && SAMPLE_COURSES.has(course.item.key) ? sampleTeachers : null);
  const plans = courses.flatMap((course) =>
    Array.from({ length: course.item.classes }, (_, index) => {
      const shape = course.item.status === 'inactive' ? SHAPES[2] : SHAPES[index];
      turn += 1;
      const teacher = teachers[turn % teachers.length];
      const helper = teachers[(turn + 5) % teachers.length];
      return { course, shape, index, teachers: assign(course, index) ?? (shape.noTeacher ? [] : turn % 4 ? [teacher] : [teacher, helper]) };
    }),
  );
  const classes = await each(plans, async ({ course, shape, index, teachers: assigned }) => {
    const schedule = source.schedules[(index + course.position) % source.schedules.length];
    const created = await admin.post(`/courses/${course.id}/classes`, {
      name: `${course.code.replace('DEMO-', '')} K${index + 1} - ${schedule}`,
      status: shape.status === 'upcoming' ? 'upcoming' : 'active',
      startDate: day(shape.start),
      endDate: shape.end === null ? null : day(shape.end),
      note: NOTE,
      teacherIds: assigned.map(({ id }) => id),
    });
    if (created) await admin.put(`/classes/${created.data.id}/schedule`, { slots: [toSlot(schedule)] });
    return created && { ...created.data, course, shape, teachers: assigned, students: [] };
  });
  add('lớp học', classes.filter(Boolean).length);
  return classes.filter(Boolean);
}

async function enrollStudents(admin, courses, classes, students, sampleStudents) {
  const plans = [];
  for (const course of courses) {
    const queue = shuffle(students);
    for (const [index, courseClass] of classes.filter((item) => item.course === course).entries()) {
      const isBig = course.item.key === 'SCRATCH' && index === 0;
      const size = isBig ? 45 : course.lessons.length ? int(8, 18) : int(4, 10);
      const samples = index === 0 && SAMPLE_COURSES.has(course.item.key) ? sampleStudents : [];
      for (const student of [...samples, ...queue.splice(0, size)]) plans.push({ student, course, courseClass });
    }
    course.waiting = queue;
  }
  const saved = await each(plans, async ({ student, course, courseClass }) => {
    const created = await admin.post('/enrollments', { studentId: student.id, courseId: course.id, classId: courseClass.id, grant: true });
    if (created) courseClass.students.push(student);
    return created && { id: created.data.id, student, course, courseClass };
  });
  add('lượt xếp lớp', saved.filter(Boolean).length);
  return saved.filter(Boolean);
}

function openPlan(classes) {
  return classes.flatMap((courseClass) => {
    if (!courseClass.teachers.length || !courseClass.shape.opened) return [];
    const count = Math.max(1, Math.round(courseClass.course.lessons.length * courseClass.shape.opened));
    courseClass.opened = courseClass.course.lessons.slice(0, count);
    return courseClass.opened.map((lesson) => ({ courseClass, lesson }));
  });
}

async function openLessons(admin, classes, teachers) {
  const sessions = new Map(await each(teachers, async (teacher) => [teacher.id, await login(teacher.username)]));
  const plan = openPlan(classes);
  await each(plan, ({ courseClass, lesson }) => sessions.get(courseClass.teachers[0].id).post(`/classes/${courseClass.id}/lessons/${lesson.id}/open`));
  add('lượt mở bài', plan.length);

  const managed = classes.filter(({ course, teachers: assigned }) => course.item.key && assigned.length).slice(0, 4);
  await each(managed, async ({ course, teachers: [teacher] }, index) => {
    await admin.patch(`/courses/${course.id}/teachers/${teacher.id}`, { canManageQuestions: true });
    const question = { ...toQuestion(source.questions[1]), prompt: `Câu hỏi thêm của giáo viên ${teacher.fullName} (${index + 1})` };
    await sessions.get(teacher.id).post(`/lessons/${course.lessons[0].id}/questions`, question);
    add('câu hỏi');
  });
  return sessions;
}

const CHOICE = new Set(['single_choice', 'true_false']);
function answer(quizQuestion, known, isRight) {
  const { id: questionId, type, options, matches } = quizQuestion;
  const right = known.options;
  if (CHOICE.has(type)) return { questionId, optionId: right.find(({ isCorrect }) => isCorrect === isRight).id };
  if (type === 'multiple_choice') {
    return { questionId, optionIds: isRight ? right.filter(({ isCorrect }) => isCorrect).map(({ id }) => id) : [options[0].id] };
  }
  if (type === 'short_answer') return { questionId, text: isRight ? right[0].content : 'em chưa biết' };
  const matchOf = new Map(right.map(({ content, matchContent }) => [content, matchContent]));
  const pairs = options.map(({ id, content }) => ({ optionId: id, matchId: matches.find((match) => match.content === matchOf.get(content)).id }));
  if (!isRight) [pairs[0].matchId, pairs[1].matchId] = [pairs[1].matchId, pairs[0].matchId];
  return { questionId, pairs };
}

async function study(admin, enrollments) {
  const lessons = new Map(enrollments.flatMap(({ courseClass }) => (courseClass.opened ?? []).map((lesson) => [lesson.id, lesson])));
  const answers = new Map();
  const withQuiz = new Set();
  await each([...lessons.keys()], async (id) => {
    for (const question of (await admin.get(`/lessons/${id}/questions`)).data) {
      answers.set(question.id, question);
      withQuiz.add(id);
    }
  });

  const byStudent = new Map();
  for (const item of enrollments.filter(({ courseClass }) => courseClass.opened?.length)) {
    byStudent.set(item.student, [...(byStudent.get(item.student) ?? []), item]);
  }
  await each([...byStudent], async ([student, items], index) => {
    // Cứ 8 học sinh thì có 1 em chưa vào học bao giờ.
    if (index % 8 === 7) return;
    const api = await login(student.username);
    if (!api) return;
    const skill = 0.45 + random() * 0.55;
    for (const { courseClass } of items) {
      const isDone = courseClass.shape.status === 'finished' || index % 5 === 0;
      const count = isDone ? courseClass.opened.length : int(1, courseClass.opened.length);
      for (const [position, lesson] of courseClass.opened.slice(0, count).entries()) {
        await api.get(`/lessons/${lesson.id}`);
        add('lượt xem bài');
        if (!withQuiz.has(lesson.id)) continue;
        if (!isDone && position === count - 1 && index % 3 === 0) continue;
        for (let turn = 0, turns = int(1, 3); turn < turns; turn += 1) {
          const quiz = await api.get(`/lessons/${lesson.id}/quiz`);
          if (!quiz) break;
          const body = { answers: quiz.data.questions.map((question) => answer(question, answers.get(question.id), random() < skill + turn * 0.15)) };
          await api.post(`/lessons/${lesson.id}/attempts`, body);
          add('lượt làm bài');
        }
      }
    }
    // Tài khoản mẫu giữ nguyên cài đặt và thông báo đang có.
    const isDemo = student.username.startsWith('demo.');
    if (isDemo && index % 4 === 0) await api.patch('/me/settings', { theme: 'dark', textSize: 'large' });
    if (isDemo && index % 3 === 0) await api.post('/notifications/read-all');
    await api.post('/auth/logout');
  });
}

async function finish(admin, courses, classes, enrollments, learners) {
  await each(classes.filter(({ shape }) => shape.status === 'finished'), ({ id }) => admin.patch(`/classes/${id}`, { status: 'finished' }));
  const closing = classes.filter(({ opened, shape }) => opened?.length > 2 && shape.status === 'active').slice(0, 4);
  await each(closing, ({ id, opened }) => admin.post(`/classes/${id}/lessons/${opened.at(-1).id}/close`));
  const active = courses.filter(({ item }) => item.key && !item.status);
  const [first] = active;
  await admin.patch(`/lessons/${first.lessons.at(-2).id}`, { isActive: false });

  const running = shuffle(enrollments.filter(({ student, courseClass }) => learners.includes(student) && courseClass.shape.status === 'active' && courseClass.course.item.key));
  await each(running.splice(0, 10), ({ id }) => admin.patch(`/enrollments/${id}`, { status: 'revoked' }));
  add('lượt thu hồi quyền', 10);

  const transfers = [];
  for (const { id, student, course } of running) {
    const target = active.find((item) => item !== course && item.waiting.includes(student));
    if (!target || transfers.some((item) => item.student === student)) continue;
    target.waiting = target.waiting.filter((item) => item !== student);
    transfers.push({ id, student, target });
    if (transfers.length === 12) break;
  }
  await each(transfers, ({ id, target }, index) => {
    const next = classes.find(({ course, shape }) => course === target && shape.status === 'active');
    return admin.post(`/enrollments/${id}/transfer`, { courseId: target.id, classId: index % 3 ? next.id : null });
  });
  add('lượt chuyển khóa', transfers.length);

  const STATUSES = ['pending', 'pending', 'confirmed', 'rejected', 'cancelled', 'unassigned'];
  const others = active.flatMap((course) => course.waiting.slice(0, 10).map((student) => ({ course, student })));
  await each(others, async ({ course, student }, index) => {
    const status = STATUSES[index % STATUSES.length];
    const created = await admin.post('/enrollments', { studentId: student.id, courseId: course.id, ...(status === 'unassigned' && { grant: true }) });
    if (created && !['pending', 'unassigned'].includes(status)) await admin.patch(`/enrollments/${created.data.id}`, { status });
  });
  add('đăng ký chờ, từ chối, hủy, chưa xếp lớp', others.length);
}

// Học sinh tự gửi yêu cầu vào khóa thật đang công khai, như trên app.
async function requestCourses(students) {
  const { data } = await client().get('/public/courses?pageSize=100');
  await each(students.slice(-20), async (student, index) => {
    const api = await login(student.username);
    await api.post('/me/enrollments', { courseId: data[index % data.length].id }, [201, 409]);
    await api.post('/auth/logout');
  });
  add('yêu cầu học sinh tự gửi', 20);
}

async function createConsultations(admin, courses) {
  await each(Array.from({ length: 45 }, (_, index) => index), async (index) => {
    const body = {
      parentName: nameOf(index + 200),
      studentName: nameOf(index + 300),
      phone: `0900000${pad(index + 500)}`,
      message: source.messages[index % source.messages.length],
      ...(index % 2 === 0 && { email: `phu.huynh${index + 1}@example.com` }),
      ...(index % 3 && { courseId: courses[index % courses.length].id }),
    };
    // Vài đơn gửi như khách ở Landing; API chỉ cho 5 lần trong 10 phút nên phần còn lại do Admin nhập.
    if (index < 3 && (await client().post('/public/consultation-requests', body, [201, 429]))?.status === 201) return;
    const status = ['new', 'contacted', 'closed'][index % 3];
    await admin.post('/consultation-requests', { ...body, status, note: status === 'new' ? '' : 'Đã gọi, phụ huynh hẹn cuối tuần.' });
  });
  add('đơn học thử', 45);
}

async function main() {
  if (!PASSWORD) throw new Error('Thiếu SEED_PASSWORD trong .env.');
  if (config.env === 'production' || !LOCAL.has(new URL(API).hostname)) throw new Error('Chỉ tạo dữ liệu thử trên máy phát triển.');
  const admin = await login(ADMIN);
  if (!admin) throw new Error(`Không đăng nhập được Admin:\n${failures.join('\n')}`);
  if ((await admin.get('/courses?q=DEMO-')).meta.total) throw new Error('Đã có dữ liệu thử. Xóa trước bằng: npm run demo-data:clean -- --yes');

  const step = async (name, work) => {
    const start = Date.now();
    const result = await work();
    console.log(`- ${name}: ${((Date.now() - start) / 1000).toFixed(1)} giây`);
    return result;
  };
  const { teachers, students } = await step('Tài khoản', () => createPeople(admin));
  const [sampleTeachers, sampleStudents] = [await findSample(admin, 'giaovien', 'teacher'), await findSample(admin, 'hocsinh', 'student')];
  await registerStudents();
  const demo = await step('Khóa học, bài học, câu hỏi', () => createCourses(admin));
  const real = await step('Đọc khóa đang có', () => loadCourses(admin));
  const courses = [...demo, ...real];
  const classes = await step('Lớp học', () => createClasses(admin, courses, teachers, sampleTeachers));
  const learners = students.slice(0, -3);
  const enrollments = await step('Xếp lớp', () => enrollStudents(admin, courses, classes, learners, sampleStudents));
  await step('Mở bài', () => openLessons(admin, classes, [...teachers, ...sampleTeachers]));
  await step('Học và làm bài', () => study(admin, enrollments));
  await step('Kết thúc lớp, chuyển khóa, thu hồi', () => finish(admin, courses, classes, enrollments, learners));
  await step('Học sinh gửi yêu cầu', () => requestCourses(learners));
  await step('Học thử', () => createConsultations(admin, real));
  await each(demo.filter(({ item }) => item.status === 'inactive'), ({ id }) => admin.patch(`/courses/${id}`, { status: 'inactive' }));
  await each(students.slice(-3), ({ id }) => admin.patch(`/users/${id}`, { status: 'locked' }));
  await admin.post('/auth/logout');

  console.log('\nĐã tạo:');
  for (const [name, amount] of Object.entries(counts)) console.log(`  ${name}: ${amount}`);
}

try {
  await main();
  if (failures.length) throw new Error(`${failures.length} lời gọi API lỗi:\n${[...new Set(failures)].slice(0, 30).join('\n')}`);
  console.log('Mọi lời gọi API đều thành công.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
