import { readFile } from 'node:fs/promises';
import { prisma } from '../src/libraries/prisma.js';

const readData = async (name) => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), 'utf8'));

const findByCode = (code) => prisma.course.findFirst({ where: { code: { equals: code, mode: 'insensitive' } } });

async function importProgram({ name, description }, index) {
  const existing = await prisma.program.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
  if (!existing) return prisma.program.create({ data: { name, description, position: index + 1 } });
  // Mô tả trống nghĩa là chương trình vừa được tạo tự động từ danh mục cũ, Admin chưa sắp xếp.
  if (existing.description) return existing;
  return prisma.program.update({ where: { id: existing.id }, data: { description, position: index + 1 } });
}

const toLesson = ({ fromSession, toSession, title, content, output }, index) => ({
  title: `Buổi ${fromSession === toSession ? fromSession : `${fromSession}-${toSession}`}: ${title}`,
  position: index + 1,
  content: `## Nội dung\n\n${content}\n\n## Sản phẩm đầu ra\n\n${output}`,
});

// Điền khung chương trình cho khóa chưa có. Phần nào Admin đã sửa khác danh mục thì giữ nguyên.
// Khóa chưa có bài học thì tạo lộ trình theo nhóm buổi.
async function importCurriculum({ code, sessionCount, sessionMinutes, curriculum, ...details }, original) {
  const course = await prisma.course.findFirst({
    where: { code: { equals: code, mode: 'insensitive' } },
    include: { _count: { select: { lessons: true } } },
  });
  if (!course || course.curriculum) return 0;
  const isUntouched = ([key]) => !course[key] || course[key] === original[key];
  const grades = ['gradeFrom', 'gradeTo'];
  const keepGrades = !grades.every((key) => course[key] === (original[key] ?? null));
  const changes = Object.entries({ ...details, overview: '' }).filter((entry) => (grades.includes(entry[0]) ? !keepGrades : isUntouched(entry)));
  await prisma.course.update({
    where: { id: course.id },
    data: {
      ...Object.fromEntries(changes),
      sessionCount: course.sessionCount ?? sessionCount,
      sessionMinutes: course.sessionMinutes ?? sessionMinutes,
      curriculum,
      ...(course._count.lessons === 0 && { lessons: { create: curriculum.modules.map(toLesson) } }),
    },
  });
  return 1;
}

// Thêm khóa chưa có theo mã; khóa đã có chỉ được điền phân loại khi Admin chưa phân loại.
try {
  const [{ programs, courses }, curricula] = await Promise.all([readData('course-catalog'), readData('course-curricula')]);
  const programIds = new Map();
  for (const [index, program] of programs.entries()) {
    programIds.set(program.name, (await importProgram(program, index)).id);
  }
  let created = 0;
  let classified = 0;
  for (const [index, { program, previous, ...course }] of courses.entries()) {
    const existing = await findByCode(course.code);
    const isClassified = existing && (existing.level || existing.gradeFrom || existing.gradeTo || existing.previousId);
    if (isClassified) continue;
    const place = {
      programId: existing?.programId ?? programIds.get(program),
      position: index + 1,
      previousId: previous ? (await findByCode(previous))?.id : null,
    };
    if (existing) {
      const { level, gradeFrom, gradeTo } = course;
      await prisma.course.update({ where: { id: existing.id }, data: { ...place, level, gradeFrom, gradeTo } });
      classified += 1;
    } else {
      await prisma.course.create({ data: { ...course, ...place, status: 'active', isPublic: true } });
      created += 1;
    }
  }
  console.log(`Danh mục: thêm ${created} khóa, phân loại ${classified} khóa, giữ nguyên ${courses.length - created - classified} khóa.`);
  let filled = 0;
  for (const item of curricula) filled += await importCurriculum(item, courses.find(({ code }) => code === item.code));
  console.log(`Khung chương trình: điền ${filled} khóa, giữ nguyên ${curricula.length - filled} khóa.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
