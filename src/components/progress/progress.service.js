import { classScope, getAccessibleCourse, getAccessibleLesson, getVisibleClassIds } from '../../libraries/access-policy.js';
import { prisma } from '../../libraries/prisma.js';
import { lessonStatus } from '../lessons/lessons.service.js';
import { resolveStudentId, toAttempt } from '../quizzes/attempts.service.js';
import { roundOrNull, summarize } from './progress-summary.js';
import { countGrantedStudents, findBestAttempts, findCourseStudents, findLessonStats, findLessonStudents } from './progress.repository.js';

export async function listStudents(user, courseId, query) {
  const classIds = await getVisibleClassIds(user, courseId, query.classId);
  const isAdmin = user.role === 'admin';
  const { rows, total } = await findCourseStudents(courseId, {
    ...query,
    classIds,
    unassigned: isAdmin && query.unassigned,
    includeRevoked: isAdmin && query.includeRevoked,
  });
  const items = rows.map((row) => ({
    student: { id: row.id, fullName: row.full_name, email: row.email, username: row.username },
    enrollmentId: row.enrollment_id,
    enrollmentStatus: row.status,
    class: row.class_id && { id: row.class_id, name: row.class_name, status: row.class_status },
    progress: summarize({ lessonCount: row.total, openedLessonCount: row.opened }, row.completed),
    averageBestPercent: roundOrNull(row.average_best),
    latestLesson: row.latest_lesson,
  }));
  return { items, total };
}

export async function listLessonStudents(user, lessonId, query) {
  const lesson = await getAccessibleLesson(user, lessonId);
  const classIds = await getVisibleClassIds(user, lesson.courseId, query.classId);
  const { rows, total } = await findLessonStudents(lesson, { ...query, classIds });
  const items = rows.map(({ id, fullName, email, username, classId, className, score, maxScore, pendingCount, ...row }) => ({
    student: { id, fullName, email, username },
    class: classId && { id: classId, name: className },
    best: row.attemptCount > 0 ? { score, maxScore, pendingCount } : null,
    ...row,
  }));
  return { items, total };
}

export async function getStudentProgress(user, courseId, requestedStudentId) {
  const course = await getAccessibleCourse(user, courseId);
  const studentId = await resolveStudentId(user, courseId, requestedStudentId);
  const [student, enrollment, lessons, bestAttempts] = await Promise.all([
    prisma.user.findUnique({ where: { id: studentId } }),
    prisma.enrollment.findUnique({
      where: { studentId_courseId: { studentId, courseId } },
      select: { class: { select: { id: true, name: true, status: true } } },
    }),
    prisma.lesson.findMany({
      where: { courseId, isActive: true },
      select: {
        id: true,
        title: true,
        position: true,
        classLessons: {
          where: { class: { enrollments: { some: { studentId } }, ...(user.role === 'teacher' && classScope(user)) } },
          select: { id: true },
        },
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
    const isOpen = lesson.classLessons.length > 0;
    const best = bestByLesson.get(lesson.id);
    return {
      lessonId: lesson.id,
      title: lesson.title,
      position: lesson.position,
      isOpen,
      hasQuiz: lesson.questions.length > 0,
      status: lessonStatus(isOpen, progress),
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
    class: enrollment?.class ?? null,
    summary: summarize(stats, items.filter((item) => item.completedAt).length),
    lessons: items,
  };
}

const STUDENT_COLUMNS = [
  'Họ và tên', 'Email', 'Tên đăng nhập', 'Lớp', 'Quyền học', 'Tổng số bài', 'Bài đã mở', 'Bài hoàn thành', 'Hoàn thành (%)',
  'Điểm ôn tập trung bình (%)',
];
const LESSON_COLUMNS = [
  'Thứ tự', 'Bài học', 'Số lớp đã mở', 'Có ôn tập', 'Số học sinh', 'Số học sinh hoàn thành', 'Số học sinh làm ôn tập',
  'Điểm ôn tập trung bình (%)',
];
const ACCESS_LABELS = { granted: 'Đang có quyền', revoked: 'Đã thu hồi' };

export async function exportStudents(user, courseId, query) {
  const { code } = await getAccessibleCourse(user, courseId);
  const { items } = await listStudents(user, courseId, query);
  const rows = items.map(({ student, class: studentClass, enrollmentStatus, progress, averageBestPercent }) => [
    student.fullName, student.email, student.username, studentClass?.name ?? 'Chưa xếp lớp', ACCESS_LABELS[enrollmentStatus], progress.totalLessons,
    progress.openedLessons, progress.completedLessons, progress.completionPercent, averageBestPercent,
  ]);
  return { filename: `tien-trinh-${code}.csv`, rows: [STUDENT_COLUMNS, ...rows] };
}

export async function exportLessonStats(user, courseId, query) {
  const { code } = await getAccessibleCourse(user, courseId);
  const { studentCount, lessons } = await getLessonStats(user, courseId, query);
  const rows = lessons.map((lesson) => [
    lesson.position, lesson.title, lesson.openClassCount, lesson.hasQuiz ? 'Có' : 'Không', studentCount,
    lesson.completedCount, lesson.attemptedCount, lesson.averageBestPercent,
  ]);
  return { filename: `ket-qua-bai-hoc-${code}.csv`, rows: [LESSON_COLUMNS, ...rows] };
}

export async function getLessonStats(user, courseId, { classId } = {}) {
  const classIds = await getVisibleClassIds(user, courseId, classId);
  const [studentCount, lessons] = await Promise.all([
    countGrantedStudents(courseId, classIds),
    findLessonStats(courseId, classIds),
  ]);
  return {
    studentCount,
    lessons: lessons.map((lesson) => ({ ...lesson, averageBestPercent: roundOrNull(lesson.averageBestPercent) })),
  };
}
