import { readFile } from 'node:fs/promises';
import { prisma } from '../src/libraries/prisma.js';

const findByCode = (code) => prisma.course.findFirst({ where: { code: { equals: code, mode: 'insensitive' } } });

async function importProgram({ name, description }, index) {
  const existing = await prisma.program.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
  if (!existing) return prisma.program.create({ data: { name, description, position: index + 1 } });
  // Mô tả trống nghĩa là chương trình vừa được tạo tự động từ danh mục cũ, Admin chưa sắp xếp.
  if (existing.description) return existing;
  return prisma.program.update({ where: { id: existing.id }, data: { description, position: index + 1 } });
}

// Thêm khóa chưa có theo mã; khóa đã có chỉ được điền phân loại khi Admin chưa phân loại.
try {
  const { programs, courses } = JSON.parse(await readFile(new URL('../data/course-catalog.json', import.meta.url), 'utf8'));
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
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
