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

export async function assignTeacher(user, courseId, teacherId) {
  await getAccessibleCourse(user, courseId);
  const teacher = await prisma.user.findUnique({ where: { id: teacherId } });
  if (!teacher) throw notFound('Không tìm thấy giáo viên.');
  if (teacher.role !== 'teacher' || teacher.status !== 'active') {
    throw invalidField('teacherId', 'Người được phân công phải là giáo viên đang hoạt động.');
  }
  try {
    const assignment = await prisma.$transaction(async (tx) => {
      const created = await tx.courseTeacher.create({
        data: { courseId, teacherId, grantedById: user.id },
        include: { teacher: true },
      });
      await notifyTeacherAssigned(tx, { courseId, teacherId });
      await recordAudit(tx, { action: 'teacher_assigned', actorId: user.id, courseId, targetUserId: teacherId });
      return created;
    });
    return toAssignment(assignment);
  } catch (error) {
    if (error.code === 'P2002') throw conflict('Giáo viên đã được phân công vào khóa học này.');
    throw error;
  }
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
    await recordAudit(tx, { action: 'teacher_revoked', actorId: user.id, courseId, targetUserId: teacherId });
  });
}
