import { AppError, conflict, inUse, invalidField, notFound } from '../../libraries/errors.js';
import { contains, orderBy, pagination } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';
import { recordAudit } from '../audit-logs/audit-logs.repository.js';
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
const WAITING = ['pending', 'confirmed'];

const course = { select: { id: true, code: true, name: true } };
const include = {
  student: true,
  course,
  class: { select: { id: true, name: true, status: true } },
  transferredTo: { select: { course } },
};

const toEnrollment = (enrollment) => ({
  id: enrollment.id,
  status: enrollment.status,
  student: toPerson(enrollment.student),
  course: enrollment.course,
  class: enrollment.class,
  transferredTo: enrollment.transferredTo?.course ?? null,
  grantedAt: enrollment.grantedAt,
  revokedAt: enrollment.revokedAt,
  createdAt: enrollment.createdAt,
  updatedAt: enrollment.updatedAt,
});

const invalidTransition = (message = 'Không thể chuyển đăng ký sang trạng thái này.') =>
  new AppError(409, 'INVALID_TRANSITION', message);

export async function listEnrollments(query) {
  const where = {
    courseId: query.courseId,
    studentId: query.studentId,
    status: query.status,
    classId: query.classId,
    ...(query.unassigned && { status: 'granted', classId: null }),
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

async function assertStudentAndCourse(studentId, courseId) {
  const [student, found] = await Promise.all([
    prisma.user.findUnique({ where: { id: studentId } }),
    prisma.course.findUnique({ where: { id: courseId } }),
  ]);
  if (!student) throw notFound('Không tìm thấy học sinh.');
  if (!found) throw notFound('Không tìm thấy khóa học.');
  if (student.role !== 'student') throw invalidField('studentId', 'Người đăng ký phải là học sinh.');
}

// Khóa dòng lớp để lớp không bị kết thúc hoặc xóa trong lúc đang xếp học sinh.
async function assertClass(tx, classId, courseId) {
  const [found] = await tx.$queryRaw`
    SELECT course_id AS "courseId", status::text FROM classes WHERE id = ${classId}::uuid FOR SHARE`;
  if (!found || found.courseId !== courseId) throw invalidField('classId', 'Lớp không thuộc khóa học này.');
  if (found.status === 'finished') throw invalidField('classId', 'Lớp đã kết thúc, hãy chọn lớp khác.');
}

async function grant(tx, admin, enrollment, classId) {
  if (classId) await assertClass(tx, classId, enrollment.courseId);
  const updated = await tx.enrollment.update({
    where: { id: enrollment.id },
    data: { status: 'granted', classId, grantedAt: new Date(), grantedById: admin.id, revokedAt: null, transferredToId: null },
    include,
  });
  await notifyStudentGranted(tx, updated);
  await audit(tx, admin, 'enrollment_granted', updated);
  return updated;
}

const audit = (tx, admin, action, { courseId, studentId, classId }) =>
  recordAudit(tx, { action, actorId: admin.id, courseId, classId, targetUserId: studentId });

async function createPending(db, studentId, courseId) {
  try {
    return await db.enrollment.create({ data: { studentId, courseId }, include });
  } catch (error) {
    if (error.code === 'P2002') throw conflict('Khóa học này đã có đăng ký của học sinh.');
    throw error;
  }
}

// Khóa mọi đăng ký của học sinh theo cùng thứ tự để hai lần chuyển khóa đồng thời không chờ lẫn nhau.
const lockStudentEnrollments = (tx, studentId) => tx.$queryRaw`
  SELECT id, course_id AS "courseId", status::text FROM enrollments
  WHERE student_id = ${studentId}::uuid ORDER BY id FOR UPDATE`;

export async function createEnrollment(admin, { studentId, courseId, classId, grant: isGranted }) {
  if (classId && !isGranted) throw invalidField('classId', 'Chỉ xếp lớp khi cấp quyền học.');
  await assertStudentAndCourse(studentId, courseId);
  if (!isGranted) return toEnrollment(await createPending(prisma, studentId, courseId));
  const enrollment = await prisma.$transaction(async (tx) => {
    await tx.enrollment.createMany({ data: [{ studentId, courseId }], skipDuplicates: true });
    const current = (await lockStudentEnrollments(tx, studentId)).find((item) => item.courseId === courseId);
    if (current.status === 'granted') throw conflict('Học sinh đang học khóa này.');
    return grant(tx, admin, current, classId);
  });
  return toEnrollment(enrollment);
}

const toOwnEnrollment = (enrollment) => ({
  id: enrollment.id,
  status: enrollment.status,
  course: enrollment.course,
  class: enrollment.class && { name: enrollment.class.name, status: enrollment.class.status },
  transferredTo: enrollment.transferredTo?.course ?? null,
  createdAt: enrollment.createdAt,
  updatedAt: enrollment.updatedAt,
});

export async function listOwnEnrollments(student) {
  const enrollments = await prisma.enrollment.findMany({
    where: { studentId: student.id },
    include,
    orderBy: orderBy('-createdAt'),
  });
  return enrollments.map(toOwnEnrollment);
}

export async function requestEnrollment(student, courseId) {
  const found = await prisma.course.findFirst({ where: { id: courseId, status: 'active', isPublic: true } });
  if (!found) throw notFound('Không tìm thấy khóa học.');
  const count = await prisma.$executeRaw`
    UPDATE enrollments SET status = 'pending', transferred_to_id = NULL, updated_at = ${new Date()}
    WHERE student_id = ${student.id}::uuid AND course_id = ${courseId}::uuid AND status IN ('rejected', 'cancelled')`;
  if (!count) await createPending(prisma, student.id, courseId);
  const where = { studentId_courseId: { studentId: student.id, courseId } };
  return toOwnEnrollment(await prisma.enrollment.findUniqueOrThrow({ where, include }));
}

export async function deleteEnrollment(id) {
  const { count } = await prisma.enrollment.deleteMany({ where: { id, grantedAt: null } });
  if (count) return;
  if (!(await prisma.enrollment.count({ where: { id } }))) throw notFound('Không tìm thấy đăng ký.');
  throw inUse('Đăng ký đã từng được cấp quyền nên phải giữ lại lịch sử. Hãy thu hồi quyền.');
}

async function changeStatus(tx, admin, current, status, classId) {
  if (!TRANSITIONS[current.status].includes(status)) throw invalidTransition();
  if (status === 'granted') return grant(tx, admin, current, classId);
  if (classId) throw invalidField('classId', 'Chỉ xếp lớp khi cấp quyền học.');
  const updated = await tx.enrollment.update({
    where: { id: current.id },
    data: { status, transferredToId: null, ...(status === 'revoked' && { revokedAt: new Date() }) },
    include,
  });
  if (status === 'revoked') await audit(tx, admin, 'enrollment_revoked', updated);
  return updated;
}

async function changeClass(tx, admin, current, classId) {
  if (current.status !== 'granted') throw invalidTransition('Chỉ xếp lớp cho học sinh đang có quyền học.');
  if (classId === current.classId) return tx.enrollment.findUniqueOrThrow({ where: { id: current.id }, include });
  if (classId) await assertClass(tx, classId, current.courseId);
  const updated = await tx.enrollment.update({ where: { id: current.id }, data: { classId }, include });
  await audit(tx, admin, 'student_class_changed', updated);
  return updated;
}

export async function updateEnrollment(admin, id, { status, classId }) {
  const enrollment = await prisma.$transaction(async (tx) => {
    const [current] = await tx.$queryRaw`
      SELECT id, course_id AS "courseId", class_id AS "classId", status::text
      FROM enrollments WHERE id = ${id}::uuid FOR UPDATE`;
    if (!current) throw notFound('Không tìm thấy đăng ký.');
    return status ? changeStatus(tx, admin, current, status, classId) : changeClass(tx, admin, current, classId);
  });
  return toEnrollment(enrollment);
}

// Dừng khóa cũ nhưng giữ kết quả; khóa mới nhận đúng tình trạng của khóa cũ (đang học hoặc đang chờ duyệt).
export async function transferEnrollment(admin, id, { courseId, classId }) {
  const found = await prisma.enrollment.findUnique({ where: { id } });
  if (!found) throw notFound('Không tìm thấy đăng ký.');
  const { studentId } = found;
  if (found.courseId === courseId) throw invalidField('courseId', 'Hãy chọn khóa học khác với khóa đang học.');
  await assertStudentAndCourse(studentId, courseId);

  const enrollment = await prisma.$transaction(async (tx) => {
    await tx.enrollment.createMany({ data: [{ studentId, courseId, status: 'cancelled' }], skipDuplicates: true });
    const enrollments = await lockStudentEnrollments(tx, studentId);
    const source = enrollments.find((item) => item.id === id);
    const target = enrollments.find((item) => item.courseId === courseId);
    if (!source) throw notFound('Không tìm thấy đăng ký.');
    const isLearning = source.status === 'granted';
    if (!isLearning && !WAITING.includes(source.status)) {
      throw invalidTransition('Chỉ chuyển khóa cho đăng ký đang học hoặc đang chờ duyệt.');
    }
    if (target.status === 'granted') throw conflict('Học sinh đang học khóa muốn chuyển đến.');
    if (!isLearning && WAITING.includes(target.status)) throw conflict('Học sinh đã đăng ký khóa muốn chuyển đến.');
    if (!isLearning && classId) throw invalidField('classId', 'Chỉ xếp lớp khi học sinh đang có quyền học.');

    const stopped = await tx.enrollment.update({
      where: { id },
      data: {
        ...(isLearning ? { status: 'revoked', revokedAt: new Date() } : { status: 'cancelled' }),
        transferredToId: target.id,
      },
    });
    if (!isLearning) {
      return tx.enrollment.update({
        where: { id: target.id },
        data: { status: source.status, transferredToId: null },
        include,
      });
    }
    await audit(tx, admin, 'enrollment_revoked', stopped);
    return grant(tx, admin, target, classId);
  });
  return toEnrollment(enrollment);
}
