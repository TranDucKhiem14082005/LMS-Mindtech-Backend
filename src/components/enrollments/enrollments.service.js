import { AppError, conflict, inUse, invalidField, notFound } from '../../libraries/errors.js';
import { contains, orderBy, pagination } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';
import { notifyStudentGranted } from '../notifications/notifications.repository.js';
import { toPerson } from '../users/users.dto.js';

const TRANSITIONS = {
  pending: ['confirmed', 'granted', 'rejected', 'cancelled'],
  confirmed: ['granted', 'cancelled'],
  granted: ['revoked'],
  revoked: ['granted'],
  rejected: ['pending'],
  cancelled: ['pending'],
};

const include = { student: true, course: { select: { id: true, code: true, name: true } } };

const toEnrollment = (enrollment) => ({
  id: enrollment.id,
  status: enrollment.status,
  student: toPerson(enrollment.student),
  course: enrollment.course,
  grantedAt: enrollment.grantedAt,
  revokedAt: enrollment.revokedAt,
  createdAt: enrollment.createdAt,
  updatedAt: enrollment.updatedAt,
});

export async function listEnrollments(query) {
  const where = {
    courseId: query.courseId,
    studentId: query.studentId,
    status: query.status,
    ...(query.q && {
      student: {
        OR: [{ fullName: contains(query.q) }, { email: contains(query.q) }, { username: contains(query.q) }],
      },
    }),
  };
  const [enrollments, total] = await Promise.all([
    prisma.enrollment.findMany({ where, include, orderBy: orderBy(query.sort), ...pagination(query) }),
    prisma.enrollment.count({ where }),
  ]);
  return { items: enrollments.map(toEnrollment), total };
}

export async function createEnrollment({ studentId, courseId }) {
  const [student, course] = await Promise.all([
    prisma.user.findUnique({ where: { id: studentId } }),
    prisma.course.findUnique({ where: { id: courseId } }),
  ]);
  if (!student) throw notFound('Không tìm thấy học sinh.');
  if (!course) throw notFound('Không tìm thấy khóa học.');
  if (student.role !== 'student') throw invalidField('studentId', 'Người đăng ký phải là học sinh.');
  try {
    return toEnrollment(await prisma.enrollment.create({ data: { studentId, courseId }, include }));
  } catch (error) {
    if (error.code === 'P2002') throw conflict('Học sinh đã có đăng ký trong khóa học này.');
    throw error;
  }
}

export async function deleteEnrollment(id) {
  const { count } = await prisma.enrollment.deleteMany({ where: { id, grantedAt: null } });
  if (count) return;
  if (!(await prisma.enrollment.count({ where: { id } }))) throw notFound('Không tìm thấy đăng ký.');
  throw inUse('Đăng ký đã từng được cấp quyền nên phải giữ lại lịch sử. Hãy thu hồi quyền.');
}

export async function changeStatus(admin, id, status) {
  const enrollment = await prisma.$transaction(async (tx) => {
    const [current] = await tx.$queryRaw`
      SELECT status::text FROM enrollments WHERE id = ${id}::uuid FOR UPDATE`;
    if (!current) throw notFound('Không tìm thấy đăng ký.');
    if (!TRANSITIONS[current.status].includes(status)) {
      throw new AppError(409, 'INVALID_TRANSITION', 'Không thể chuyển đăng ký sang trạng thái này.');
    }
    const now = new Date();
    const updated = await tx.enrollment.update({
      where: { id },
      data: {
        status,
        ...(status === 'granted' && { grantedAt: now, grantedById: admin.id, revokedAt: null }),
        ...(status === 'revoked' && { revokedAt: now }),
      },
      include,
    });
    if (status === 'granted') await notifyStudentGranted(tx, updated);
    return updated;
  });
  return toEnrollment(enrollment);
}
