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

export function classScope(user) {
  switch (user.role) {
    case 'admin':
      return {};
    case 'teacher':
      return {
        teachers: { some: { teacherId: user.id } },
        course: { teachers: { some: { teacherId: user.id, revokedAt: null } } },
      };
    default:
      return { enrollments: { some: { studentId: user.id, status: 'granted' } } };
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

export async function getAccessibleClass(user, classId, db = prisma) {
  const courseClass = await db.courseClass.findUnique({ where: { id: classId } });
  if (!courseClass) throw notFound('Không tìm thấy lớp học.');
  if (!(await db.courseClass.count({ where: { AND: [{ id: classId }, classScope(user)] } }))) {
    throw forbidden('Bạn không phụ trách lớp học này.');
  }
  return courseClass;
}

// Admin xem mọi học sinh của khóa (null: không lọc theo lớp), giáo viên chỉ xem lớp mình dạy.
export async function getVisibleClassIds(user, courseId, classId) {
  await getAccessibleCourse(user, courseId);
  if (classId) {
    const courseClass = await getAccessibleClass(user, classId);
    if (courseClass.courseId !== courseId) throw notFound('Không tìm thấy lớp học.');
    return [classId];
  }
  if (user.role === 'admin') return null;
  const classes = await prisma.courseClass.findMany({
    where: { AND: [{ courseId }, classScope(user)] },
    select: { id: true },
  });
  return classes.map(({ id }) => id);
}

export async function getAccessibleLesson(user, lessonId, db = prisma) {
  const lesson = await db.lesson.findUnique({ where: { id: lessonId } });
  if (!lesson) throw notFound('Không tìm thấy bài học.');
  const course = await getAccessibleCourse(user, lesson.courseId, db);
  if (!lesson.isActive && user.role !== 'admin') throw forbidden('Bài học này đang được ẩn.');
  if (user.role === 'student' && !(await db.classLesson.count({ where: { lessonId, class: classScope(user) } }))) {
    throw new AppError(403, 'LESSON_NOT_OPEN', 'Bài học này chưa được giáo viên mở.');
  }
  return { ...lesson, course };
}

// Admin bật quyền soạn câu hỏi cho từng giáo viên trong từng khóa học.
export async function findManagedCourseIds(user, courseIds, db = prisma) {
  if (user.role === 'admin') return new Set(courseIds);
  if (user.role !== 'teacher') return new Set();
  const assignments = await db.courseTeacher.findMany({
    where: { teacherId: user.id, courseId: { in: courseIds }, revokedAt: null, canManageQuestions: true },
    select: { courseId: true },
  });
  return new Set(assignments.map(({ courseId }) => courseId));
}

export const canManageQuestions = async (user, courseId, db = prisma) =>
  (await findManagedCourseIds(user, [courseId], db)).has(courseId);

export async function getManagedLesson(user, lessonId, db = prisma) {
  const lesson = await getAccessibleLesson(user, lessonId, db);
  if (!(await canManageQuestions(user, lesson.courseId, db))) {
    throw forbidden('Bạn chưa được cấp quyền soạn câu hỏi trong khóa học này.');
  }
  return lesson;
}

// Admin tra cứu được cả học sinh đã bị thu hồi quyền; giáo viên chỉ xem học sinh đang học lớp mình dạy.
export async function getVisibleStudent(user, courseId, studentId, db = prisma) {
  const enrollment = await db.enrollment.findUnique({
    where: { studentId_courseId: { studentId, courseId } },
    include: { student: true },
  });
  if (!enrollment) throw notFound('Không tìm thấy học sinh trong khóa học này.');
  const isGranted = enrollment.status === 'granted' && enrollment.student.role === 'student';
  if (user.role !== 'admin') {
    if (!isGranted) throw forbidden('Học sinh không còn quyền trong khóa học này.');
    const isTaught =
      enrollment.classId && (await db.courseClass.count({ where: { AND: [{ id: enrollment.classId }, classScope(user)] } }));
    if (!isTaught) throw forbidden('Học sinh không thuộc lớp bạn phụ trách.');
  }
  return enrollment.student;
}
