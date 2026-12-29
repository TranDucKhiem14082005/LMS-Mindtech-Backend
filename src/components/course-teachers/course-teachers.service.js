import { getAccessibleCourse } from '../../libraries/access-policy.js';
import { conflict, invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { recordAudit } from '../audit-logs/audit-logs.repository.js';
import { notifyTeacherAssigned } from '../notifications/notifications.repository.js';
import { toPerson } from '../users/users.dto.js';

const toAssignment = ({ teacher, grantedAt, canManageQuestions }) => ({
  teacher: toPerson(teacher),
  grantedAt,
  canManageQuestions,
});

export async function listTeachers(user, courseId) {
  await getAccessibleCourse(user, courseId);
  const assignments = await prisma.courseTeacher.findMany({
    where: { courseId, revokedAt: null, teacher: { role: 'teacher' } },
    include: { teacher: true },
    orderBy: [{ teacher: { fullName: 'asc' } }, { id: 'asc' }],
  });
  return assignments.map(toAssignment);
}

export async function findActiveTeacher(teacherId, field = 'teacherId', db = prisma) {
  const teacher = await db.user.findUnique({ where: { id: teacherId } });
  if (!teacher) throw notFound('Không tìm thấy giáo viên.');
  if (teacher.role !== 'teacher' || teacher.status !== 'active') {
    throw invalidField(field, 'Người được phân công phải là giáo viên đang hoạt động.');
  }
  return teacher;
}

// Trả về false khi giáo viên đã có quyền vào khóa từ trước.
export async function assignInTransaction(tx, admin, courseId, teacherId) {
  const { count } = await tx.courseTeacher.createMany({
    data: [{ courseId, teacherId, grantedById: admin.id }],
    skipDuplicates: true,
  });
  if (!count) {
    await lockAssignment(tx, courseId, teacherId);
    return false;
  }
  await notifyTeacherAssigned(tx, { courseId, teacherId });
  await recordAudit(tx, { action: 'teacher_assigned', actorId: admin.id, courseId, targetUserId: teacherId });
  return true;
}

export async function assignTeacher(user, courseId, teacherId) {
  await getAccessibleCourse(user, courseId);
  await findActiveTeacher(teacherId);
  const isNew = await prisma.$transaction((tx) => assignInTransaction(tx, user, courseId, teacherId));
  if (!isNew) throw conflict('Giáo viên đã được phân công vào khóa học này.');
  return toAssignment(
    await prisma.courseTeacher.findFirstOrThrow({ where: { courseId, teacherId, revokedAt: null }, include: { teacher: true } }),
  );
}

async function lockAssignment(tx, courseId, teacherId) {
  const [assignment] = await tx.$queryRaw`
    SELECT id, can_manage_questions AS "canManageQuestions" FROM course_teachers
    WHERE course_id = ${courseId}::uuid AND teacher_id = ${teacherId}::uuid AND revoked_at IS NULL FOR UPDATE`;
  if (!assignment) throw notFound('Giáo viên không được phân công vào khóa học này.');
  return assignment;
}

export async function setQuestionPermission(user, courseId, teacherId, canManageQuestions) {
  await getAccessibleCourse(user, courseId);
  const assignment = await prisma.$transaction(async (tx) => {
    const current = await lockAssignment(tx, courseId, teacherId);
    if (current.canManageQuestions !== canManageQuestions) {
      const action = canManageQuestions ? 'question_permission_granted' : 'question_permission_revoked';
      await recordAudit(tx, { action, actorId: user.id, courseId, targetUserId: teacherId });
    }
    return tx.courseTeacher.update({
      where: { id: current.id },
      data: { canManageQuestions },
      include: { teacher: true },
    });
  });
  return toAssignment(assignment);
}

export async function revokeTeacher(user, courseId, teacherId) {
  await getAccessibleCourse(user, courseId);
  await prisma.$transaction(async (tx) => {
    const { id } = await lockAssignment(tx, courseId, teacherId);
    await tx.courseTeacher.update({ where: { id }, data: { revokedAt: new Date() } });
    await tx.classTeacher.deleteMany({ where: { teacherId, class: { courseId } } });
    await recordAudit(tx, { action: 'teacher_revoked', actorId: user.id, courseId, targetUserId: teacherId });
  });
}
