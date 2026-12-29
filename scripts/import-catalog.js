import { readFile } from 'node:fs/promises';
import { prisma } from '../src/libraries/prisma.js';

// Chỉ thêm khóa chưa có theo mã, không sửa khóa đã có.
try {
  const catalog = JSON.parse(await readFile(new URL('../data/course-catalog.json', import.meta.url), 'utf8'));
  let created = 0;
  for (const course of catalog) {
    const existing = await prisma.course.findFirst({ where: { code: { equals: course.code, mode: 'insensitive' } } });
    if (existing) continue;
    await prisma.course.create({ data: { ...course, status: 'active', isPublic: true } });
    created += 1;
  }
  console.log(`Danh mục: thêm ${created} khóa, bỏ qua ${catalog.length - created} khóa đã có.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
