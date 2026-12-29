import { courseScope } from '../../libraries/access-policy.js';
import { prisma } from '../../libraries/prisma.js';
import { getCourseStats } from '../courses/courses.repository.js';
import { roundOrNull, summarize, toPercent } from '../progress/progress-summary.js';
import { countCompletedLessons, getCourseAverages } from '../progress/progress.repository.js';

const BY_NAME = [{ name: 'asc' }, { id: 'asc' }];
const ADMIN_COURSE_LIMIT = 10;
const RECENT_ATTEMPT_LIMIT = 5;

async function loadCoursesWithStats(where) {
  const courses = await prisma.course.findMany({ where, orderBy: BY_NAME });
  const ids = courses.map((course) => course.id);
  const [statsOf, averagesOf] = await Promise.all([getCourseStats(ids), getCourseAverages(ids)]);
  return courses.map((course) => ({ ...course, ...statsOf(course.id), ...averagesOf(course.id) }));
}

const averageCompletion = ({ completedCount, studentCount, lessonCount }) =>
  toPercent(completedCount, studentCount * lessonCount);

async function adminDashboard() {
  const [studentCount, teacherCount, courseCount, grantedCount, activeCourses] = await Promise.all([
    prisma.user.count({ where: { role: 'student', status: { not: 'pending' } } }),
    prisma.user.count({ where: { role: 'teacher', status: { not: 'pending' } } }),
    prisma.course.count(),
    prisma.enrollment.count({ where: { status: 'granted', student: { role: 'student' } } }),
    loadCoursesWithStats({ status: 'active' }),
  ]);
  const activeEnrollments = activeCourses.reduce((sum, course) => sum + course.studentCount, 0);
  const completedCourses = activeCourses.reduce(
    (sum, course) => sum + (course.lessonCount ? course.completedCount / course.lessonCount : 0),
    0,
  );
  return {
    role: 'admin',
    studentCount,
    teacherCount,
    courseCount,
    activeCourseCount: activeCourses.length,
    grantedCount,
    averageCompletionPercent: toPercent(completedCourses, activeEnrollments),
    courses: activeCourses
      .toSorted((a, b) => b.studentCount - a.studentCount)
      .slice(0, ADMIN_COURSE_LIMIT)
      .map((course) => ({
        id: course.id,
        code: course.code,
        name: course.name,
        studentCount: course.studentCount,
        averageCompletionPercent: averageCompletion(course),
      })),
  };
}

async function teacherDashboard(user) {
  const courses = await loadCoursesWithStats(courseScope(user));
  return {
    role: 'teacher',
    courses: courses.map((course) => ({
      id: course.id,
      code: course.code,
      name: course.name,
      studentCount: course.studentCount,
      totalLessons: course.lessonCount,
      openedLessons: course.openedLessonCount,
      averageCompletionPercent: averageCompletion(course),
      averageBestPercent: roundOrNull(course.averageBest),
    })),
  };
}

async function studentDashboard(user) {
  const scope = courseScope(user);
  const [courses, attempts] = await Promise.all([
    prisma.course.findMany({
      where: scope,
      orderBy: BY_NAME,
      include: {
        lessons: {
          where: {
            isActive: true,
            openedAt: { not: null },
            progress: { none: { userId: user.id, completedAt: { not: null } } },
          },
          select: { id: true, title: true, position: true },
          orderBy: { position: 'asc' },
        },
      },
    }),
    prisma.quizAttempt.findMany({
      where: { userId: user.id, lesson: { course: scope } },
      include: { lesson: { select: { title: true, isActive: true, openedAt: true, course: { select: { name: true } } } } },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      take: RECENT_ATTEMPT_LIMIT,
    }),
  ]);
  const ids = courses.map((course) => course.id);
  const [statsOf, completedOf] = await Promise.all([getCourseStats(ids), countCompletedLessons(user.id, ids)]);
  return {
    role: 'student',
    courses: courses.map((course) => {
      const progress = summarize(statsOf(course.id), completedOf(course.id));
      return {
        id: course.id,
        code: course.code,
        name: course.name,
        hasThumbnail: Boolean(course.thumbnailKey),
        progress,
        openLessons: course.lessons,
        lockedLessonCount: progress.totalLessons - progress.openedLessons,
      };
    }),
    recentAttempts: attempts.map((attempt) => ({
      attemptId: attempt.id,
      lessonId: attempt.lessonId,
      lessonTitle: attempt.lesson.title,
      courseName: attempt.lesson.course.name,
      score: attempt.score,
      maxScore: attempt.maxScore,
      submittedAt: attempt.submittedAt,
      isOpen: attempt.lesson.isActive && Boolean(attempt.lesson.openedAt),
    })),
  };
}

const DASHBOARDS = { admin: adminDashboard, teacher: teacherDashboard, student: studentDashboard };

export const getDashboard = (user) => DASHBOARDS[user.role](user);
