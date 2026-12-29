import { getAccessibleCourse } from '../../libraries/access-policy.js';
import { conflict, invalidField, notFound } from '../../libraries/errors.js';
import { prisma } from '../../libraries/prisma.js';
import { notifyTeacherAssigned } from '../notifications/notifications.repository.js';
import { toPerson } from '../users/users.dto.js';

const toAssignment = ({ teacher, grantedAt }) => ({ teacher: toPerson(teacher), grantedAt });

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
      return created;
    });
    return toAssignment(assignment);
  } catch (error) {
    if (error.code === 'P2002') throw conflict('Giáo viên đã được phân công vào khóa học này.');
    throw error;
  }
}

export async function revokeTeacher(user, courseId, teacherId) {
  await getAccessibleCourse(user, courseId);
  const { count } = await prisma.courseTeacher.updateMany({
    where: { courseId, teacherId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (!count) throw notFound('Giáo viên không được phân công vào khóa học này.');
}
