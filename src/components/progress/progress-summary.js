// Chưa xong hết thì không hiển thị 100%, dù phép làm tròn cho ra 100.
export function toPercent(done, total) {
  if (!total) return 0;
  return done >= total ? 100 : Math.min(99, Math.round((done / total) * 100));
}

export const summarize = ({ lessonCount, openedLessonCount }, completedLessons) => ({
  totalLessons: lessonCount,
  openedLessons: openedLessonCount,
  completedLessons,
  completionPercent: toPercent(completedLessons, lessonCount),
});

export const roundOrNull = (value) => (value === null || value === undefined ? null : Math.round(Number(value)));
