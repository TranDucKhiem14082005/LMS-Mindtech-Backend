import { AppError, forbidden, notFound } from './errors.js';
import { prisma } from './prisma.js';

export const requireRole =
  (...roles) =>
  (req, res, next) =>
    next(roles.includes(req.user.role) ? undefined : forbidden());

export function courseScope(user) {
  switch (user.role) {
    case 'admin':
      return {};
    case 'teacher':
      return { teachers: { some: { teacherId: user.id, revokedAt: null } } };
    default:
      return { status: 'active', enrollments: { some: { studentId: user.id, status: 'granted' } } };
  }
}

export async function getAccessibleCourse(user, courseId, db = prisma) {
  const course = await db.course.findUnique({ where: { id: courseId } });
  if (!course) throw notFound('Không tìm thấy khóa học.');
  if (user.role !== 'admin') {
    const allowed = await db.course.count({ where: { AND: [{ id: courseId }, courseScope(user)] } });
    if (!allowed) throw forbidden('Bạn không có quyền truy cập khóa học này.');
  }
  return course;
}

export async function getAccessibleLesson(user, lessonId, db = prisma) {
  const lesson = await db.lesson.findUnique({ where: { id: lessonId } });
  if (!lesson) throw notFound('Không tìm thấy bài học.');
  const course = await getAccessibleCourse(user, lesson.courseId, db);
  if (!lesson.isActive && user.role !== 'admin') throw forbidden('Bài học này đang được ẩn.');
  if (!lesson.openedAt && user.role === 'student') {
    throw new AppError(403, 'LESSON_NOT_OPEN', 'Bài học này chưa được giáo viên mở.');
  }
  return { ...lesson, course };
}

// Admin tra cứu được cả học sinh đã bị thu hồi quyền; giáo viên chỉ xem học sinh đang có quyền.
export async function getVisibleStudent(user, courseId, studentId, db = prisma) {
  const enrollment = await db.enrollment.findUnique({
    where: { studentId_courseId: { studentId, courseId } },
    include: { student: true },
  });
  if (!enrollment) throw notFound('Không tìm thấy học sinh trong khóa học này.');
  const isGranted = enrollment.status === 'granted' && enrollment.student.role === 'student';
  if (user.role !== 'admin' && !isGranted) throw forbidden('Học sinh không còn quyền trong khóa học này.');
  return enrollment.student;
}
