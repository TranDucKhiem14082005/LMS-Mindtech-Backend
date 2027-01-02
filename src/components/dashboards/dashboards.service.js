import { classScope, courseScope } from '../../libraries/access-policy.js';
import { prisma } from '../../libraries/prisma.js';
import { findClasses } from '../classes/classes.service.js';
import { BY_PROGRAM } from '../courses/course-order.js';
import { countOpenedLessons, findStudentClasses, getCourseStats } from '../courses/courses.repository.js';
import { summarize, toPercent } from '../progress/progress-summary.js';
import { countCompletedLessons, getCourseAverages } from '../progress/progress.repository.js';
import { countPendingEssays } from '../quizzes/essays.service.js';

const ADMIN_COURSE_LIMIT = 10;
const RECENT_ATTEMPT_LIMIT = 5;

async function loadCoursesWithStats(where) {
  const courses = await prisma.course.findMany({ where, orderBy: BY_PROGRAM });
  const ids = courses.map((course) => course.id);
  const [statsOf, averagesOf] = await Promise.all([getCourseStats(ids), getCourseAverages(ids)]);
  return courses.map((course) => ({ ...course, ...statsOf(course.id), ...averagesOf(course.id) }));
}

const averageCompletion = ({ completedCount, studentCount, lessonCount }) =>
  toPercent(completedCount, studentCount * lessonCount);

// Những việc Admin cần xử lý, hiện ở đầu trang Tổng quan.
async function countPendingWork(user) {
  const [pendingEnrollments, confirmedEnrollments, unassignedStudents, newConsultations, classesWithoutTeacher, pendingEssays] =
    await Promise.all([
      prisma.enrollment.count({ where: { status: 'pending' } }),
      prisma.enrollment.count({ where: { status: 'confirmed' } }),
      prisma.enrollment.count({ where: { status: 'granted', classId: null, student: { role: 'student' } } }),
      prisma.consultationRequest.count({ where: { status: 'new' } }),
      prisma.courseClass.count({
        where: { status: { not: 'finished' }, teachers: { none: { teacher: { role: 'teacher' } } } },
      }),
      countPendingEssays(user),
    ]);
  return { pendingEnrollments, confirmedEnrollments, unassignedStudents, newConsultations, classesWithoutTeacher, pendingEssays };
}

async function adminDashboard(user) {
  const [studentCount, teacherCount, courseCount, grantedCount, activeCourses, activeClassCount, todo] = await Promise.all([
    prisma.user.count({ where: { role: 'student' } }),
    prisma.user.count({ where: { role: 'teacher' } }),
    prisma.course.count(),
    prisma.enrollment.count({ where: { status: 'granted', student: { role: 'student' } } }),
    loadCoursesWithStats({ status: 'active' }),
    prisma.courseClass.count({ where: { status: 'active' } }),
    countPendingWork(user),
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
    activeClassCount,
    todo,
    grantedCount,
    averageCompletionPercent: toPercent(completedCourses, activeEnrollments),
    courses: activeCourses
      .filter((course) => course.studentCount > 0)
      .toSorted((a, b) => b.studentCount - a.studentCount)
      .slice(0, ADMIN_COURSE_LIMIT)
      .map((course) => ({
        id: course.id,
        code: course.code,
        name: course.name,
        studentCount: course.studentCount,
        activeClassCount: course.activeClassCount,
        averageCompletionPercent: averageCompletion(course),
      })),
  };
}

async function teacherDashboard(user) {
  const [classes, coursesWithoutClass, pendingEssays] = await Promise.all([
    findClasses(user, {}),
    prisma.course.findMany({
      where: { AND: [courseScope(user), { classes: { none: classScope(user) } }] },
      select: { id: true, code: true, name: true },
      orderBy: BY_PROGRAM,
    }),
    countPendingEssays(user),
  ]);
  return { role: 'teacher', classes, coursesWithoutClass, pendingEssays };
}

async function studentDashboard(user) {
  const scope = courseScope(user);
  const [courses, attempts] = await Promise.all([
    prisma.course.findMany({
      where: scope,
      orderBy: BY_PROGRAM,
      include: {
        lessons: {
          where: {
            isActive: true,
            classLessons: { some: { class: classScope(user) } },
            progress: { none: { userId: user.id, completedAt: { not: null } } },
          },
          select: { id: true, title: true, position: true },
          orderBy: { position: 'asc' },
        },
      },
    }),
    prisma.quizAttempt.findMany({
      where: { userId: user.id, lesson: { course: scope } },
      include: {
        lesson: {
          select: {
            title: true,
            isActive: true,
            course: { select: { name: true } },
            classLessons: { where: { class: classScope(user) }, select: { id: true } },
          },
        },
      },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      take: RECENT_ATTEMPT_LIMIT,
    }),
  ]);
  const ids = courses.map((course) => course.id);
  const [statsOf, completedOf, openedOf, classOf] = await Promise.all([
    getCourseStats(ids),
    countCompletedLessons(user.id, ids),
    countOpenedLessons(user.id, ids),
    findStudentClasses(user.id, ids),
  ]);
  return {
    role: 'student',
    courses: courses.map((course) => {
      const counts = { lessonCount: statsOf(course.id).lessonCount, openedLessonCount: openedOf(course.id) };
      const progress = summarize(counts, completedOf(course.id));
      return {
        id: course.id,
        code: course.code,
        name: course.name,
        class: classOf(course.id),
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
      pendingCount: attempt.pendingCount,
      submittedAt: attempt.submittedAt,
      isOpen: attempt.lesson.isActive && attempt.lesson.classLessons.length > 0,
    })),
  };
}

const DASHBOARDS = { admin: adminDashboard, teacher: teacherDashboard, student: studentDashboard };

export const getDashboard = (user) => DASHBOARDS[user.role](user);
