import { blockWhenInUse, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { assertSameIds } from '../../libraries/same-ids.js';

const PROGRAM_ORDER_LOCK = 730_002;
const include = { _count: { select: { courses: true } } };
const toProgram = ({ id, name, description, position, _count }) => ({
  id,
  name,
  description,
  position,
  courseCount: _count.courses,
});

const lockPrograms = (tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(${PROGRAM_ORDER_LOCK}::bigint)`;

export async function listPrograms() {
  const programs = await prisma.program.findMany({ include, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
  return programs.map(toProgram);
}

export const createProgram = (data) =>
  prisma.$transaction(async (tx) => {
    await lockPrograms(tx);
    const { _max } = await tx.program.aggregate({ _max: { position: true } });
    return toProgram(await tx.program.create({ data: { ...data, position: (_max.position ?? 0) + 1 }, include }));
  });

export const updateProgram = async (id, data) =>
  toProgram(await prisma.program.update({ where: { id }, data, include }));

export const deleteProgram = (id) =>
  blockWhenInUse('Chương trình còn khóa học nên không xóa được. Hãy chuyển các khóa sang chương trình khác trước.', () =>
    prisma.program.delete({ where: { id } }),
  );

export async function reorderPrograms(programIds) {
  await prisma.$transaction(async (tx) => {
    await lockPrograms(tx);
    const existing = await tx.program.findMany({ select: { id: true } });
    assertSameIds(existing, programIds, 'programIds', 'Danh sách phải gồm đủ mọi chương trình, không trùng.');
    await tx.$executeRaw`
      UPDATE programs p SET position = o.position, updated_at = ${new Date()}
      FROM unnest(${programIds}::uuid[]) WITH ORDINALITY AS o(id, position)
      WHERE p.id = o.id AND p.position <> o.position`;
  });
  return listPrograms();
}

export const reorderCourses = (programId, courseIds) =>
  prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`SELECT id FROM programs WHERE id = ${programId}::uuid FOR NO KEY UPDATE`;
    if (!rows.length) throw notFound('Không tìm thấy chương trình.');
    const existing = await tx.course.findMany({ where: { programId }, select: { id: true } });
    assertSameIds(existing, courseIds, 'courseIds', 'Danh sách phải gồm đủ mọi khóa của chương trình, không trùng.');
    await tx.$executeRaw`
      UPDATE courses c SET position = o.position
      FROM unnest(${courseIds}::uuid[]) WITH ORDINALITY AS o(id, position)
      WHERE c.id = o.id AND c.position <> o.position`;
  });
