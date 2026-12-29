import { hashPassword, passwordSchema } from '../src/components/auth/passwords.js';
import { recordView } from '../src/components/lessons/completion.repository.js';
import { getQuiz, submitAttempt } from '../src/components/quizzes/attempts.service.js';
import { config } from '../src/config/index.js';
import { prisma } from '../src/libraries/prisma.js';
import { COURSES, USERS } from './seed-data.js';

async function seedUsers(password) {
  const passwordHash = await hashPassword(password);
  const users = {};
  for (const data of USERS) {
    users[data.username] = await prisma.user.upsert({
      where: { username: data.username },
      update: {},
      create: { ...data, passwordHash },
    });
  }
  return users;
}

const toQuestionRow = ({ options, ...question }, index) => ({
  ...question,
  position: index + 1,
  options: { create: options.map((option, optionIndex) => ({ ...option, position: optionIndex + 1 })) },
});

async function seedCourse({ lessons, openedLessons, ...course }, teacher) {
  const existing = await prisma.course.findFirst({ where: { code: course.code } });
  if (existing) return { course: existing, isNew: false };
  const created = await prisma.course.create({
    data: {
      ...course,
      lessons: {
        create: lessons.map(({ questions, ...lesson }, index) => ({
          ...lesson,
          position: index + 1,
          ...(index < openedLessons && { openedAt: new Date(), openedById: teacher.id }),
          questions: { create: questions.map(toQuestionRow) },
        })),
      },
    },
  });
  return { course: created, isNew: true };
}

async function seedAccess(course, { admin, giaovien, ...others }) {
  await prisma.courseTeacher.create({
    data: { courseId: course.id, teacherId: giaovien.id, grantedById: admin.id },
  });
  await prisma.enrollment.createMany({
    data: [others.hocsinh, others.hocsinh2, others.hocsinh3].map((student) => ({
      studentId: student.id,
      courseId: course.id,
      status: 'granted',
      grantedAt: new Date(),
      grantedById: admin.id,
    })),
  });
}

async function answerQuiz(student, lessonId, correctCount) {
  const { questions } = await getQuiz(student, lessonId);
  const keys = await prisma.questionOption.findMany({ where: { question: { lessonId } } });
  const answers = questions.map((question, index) => {
    const option = keys.find((key) => key.questionId === question.id && key.isCorrect === index < correctCount);
    return { questionId: question.id, optionId: option.id };
  });
  await submitAttempt(student, lessonId, answers);
}

// hocsinh để trống cho demo; hocsinh2 đã xong bài 1 (2 lượt); hocsinh3 mới xem bài 1.
async function seedProgress(course, { hocsinh2, hocsinh3 }) {
  const lesson = await prisma.lesson.findFirst({ where: { courseId: course.id, position: 1 } });
  await recordView(prisma, lesson.id, hocsinh2.id);
  await recordView(prisma, lesson.id, hocsinh3.id);
  await answerQuiz(hocsinh2, lesson.id, 2);
  await answerQuiz(hocsinh2, lesson.id, 3);
}

async function main() {
  if (config.env === 'production') throw new Error('Không được chạy seed khi NODE_ENV=production.');
  const password = passwordSchema.safeParse(process.env.SEED_PASSWORD);
  if (!password.success) throw new Error('Cần SEED_PASSWORD dài từ 8 đến 72 byte.');

  const users = await seedUsers(password.data);
  for (const data of COURSES) {
    const { course, isNew } = await seedCourse(data, users.giaovien);
    if (isNew && course.code === 'ROB-BETA') {
      await seedAccess(course, users);
      await seedProgress(course, users);
    }
  }
  console.log(`Seed xong: ${USERS.length} tài khoản, ${COURSES.length} khóa học.`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
