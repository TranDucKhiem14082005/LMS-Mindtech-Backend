// Khóa bài trước khi đọc để không sót tệp vừa được tải lên cùng lúc với việc xóa.
export async function lockLessonObjects(tx, where) {
  const lessons = await tx.lesson.findMany({ where, select: { id: true }, orderBy: { id: 'asc' } });
  const lessonIds = lessons.map(({ id }) => id);
  await tx.$queryRaw`SELECT id FROM lessons WHERE id = ANY(${lessonIds}::uuid[]) ORDER BY id FOR UPDATE`;
  const inLessons = { lessonId: { in: lessonIds } };
  const [assets, questions] = [
    await tx.lessonAsset.findMany({ where: { ...inLessons, objectKey: { not: null } }, select: { objectKey: true } }),
    await tx.question.findMany({ where: { ...inLessons, imageKey: { not: null } }, select: { imageKey: true } }),
  ];
  return [...assets.map(({ objectKey }) => objectKey), ...questions.map(({ imageKey }) => imageKey)];
}
