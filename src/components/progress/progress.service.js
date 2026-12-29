import { getAccessibleCourse } from '../../libraries/access-policy.js';
import { prisma } from '../../libraries/prisma.js';
import { getCourseStats } from '../courses/courses.repository.js';
import { lessonStatus } from '../lessons/lessons.service.js';
import { resolveStudentId, toAttempt } from '../quizzes/attempts.service.js';
import { roundOrNull, summarize } from './progress-summary.js';
import { findBestAttempts, findCourseStudents, findLessonStats } from './progress.repository.js';

export async function listStudents(user, courseId, query) {
  await getAccessibleCourse(user, courseId);
  const includeRevoked = query.includeRevoked && user.role === 'admin';
  const [{ rows, total }, statsOf] = await Promise.all([
    findCourseStudents(courseId, { ...query, includeRevoked }),
    getCourseStats([courseId]),
  ]);
  const items = rows.map((row) => ({
    student: { id: row.id, fullName: row.full_name, email: row.email, username: row.username },
    enrollmentStatus: row.status,
    progress: summarize(statsOf(courseId), row.completed),
    averageBestPercent: roundOrNull(row.average_best),
  }));
  return { items, total };
}

export async function getStudentProgress(user, courseId, requestedStudentId) {
  const course = await getAccessibleCourse(user, courseId);
  const studentId = await resolveStudentId(user, courseId, requestedStudentId);
  const [student, lessons, bestAttempts] = await Promise.all([
    prisma.user.findUnique({ where: { id: studentId } }),
    prisma.lesson.findMany({
      where: { courseId, isActive: true },
      select: {
        id: true,
        title: true,
        position: true,
        openedAt: true,
        questions: { where: { isActive: true }, select: { id: true }, take: 1 },
        progress: { where: { userId: studentId } },
      },
      orderBy: { position: 'asc' },
    }),
    findBestAttempts(studentId, courseId),
  ]);
  const bestByLesson = new Map(bestAttempts.map((attempt) => [attempt.lessonId, attempt]));

  const items = lessons.map((lesson) => {
    const [progress] = lesson.progress;
    const best = bestByLesson.get(lesson.id);
    return {
      lessonId: lesson.id,
      title: lesson.title,
      position: lesson.position,
      isOpen: Boolean(lesson.openedAt),
      hasQuiz: lesson.questions.length > 0,
      status: lessonStatus(lesson, progress),
      firstViewedAt: progress?.firstViewedAt ?? null,
      completedAt: progress?.completedAt ?? null,
      attemptCount: best?.attemptCount ?? 0,
      best: best ? toAttempt(best) : null,
    };
  });
  const stats = { lessonCount: items.length, openedLessonCount: items.filter((item) => item.isOpen).length };
  return {
    course: { id: course.id, code: course.code, name: course.name },
    student: { id: student.id, fullName: student.fullName },
    summary: summarize(stats, items.filter((item) => item.completedAt).length),
    lessons: items,
  };
}

export async function getLessonStats(user, courseId) {
  await getAccessibleCourse(user, courseId);
  const [statsOf, lessons] = await Promise.all([getCourseStats([courseId]), findLessonStats(courseId)]);
  return {
    studentCount: statsOf(courseId).studentCount,
    lessons: lessons.map((lesson) => ({ ...lesson, averageBestPercent: roundOrNull(lesson.averageBestPercent) })),
  };
}
