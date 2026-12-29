import { createHash } from 'node:crypto';
import { invalidField, notFound } from '../../libraries/errors.js';
import { contains, orderBy, pagination } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';
import { reserve } from '../../libraries/rate-limiter.js';

const include = { course: { select: { id: true, code: true, name: true } } };

const toRequest = ({ id, parentName, studentName, phone, email, message, course, status, note, createdAt, updatedAt }) => ({
  id, parentName, studentName, phone, email, message, course, status, note, createdAt, updatedAt,
});

export async function submitRequest(data, ip) {
  if (data.courseId) {
    const course = await prisma.course.findFirst({ where: { id: data.courseId, status: 'active', isPublic: true } });
    if (!course) throw invalidField('courseId', 'Khóa học không còn được giới thiệu.');
  }
  await reserve(`lms:v1:rate_limit:consultation:${createHash('sha256').update(ip).digest('hex')}`, {
    max: 5,
    windowSeconds: 600,
    message: (minutes) => `Bạn đã gửi nhiều đăng ký liên tiếp. Hãy thử lại sau ${minutes} phút.`,
  });
  await prisma.consultationRequest.create({ data });
}

export async function listRequests(query) {
  const where = {
    status: query.status,
    ...(query.q && {
      OR: ['parentName', 'studentName', 'phone', 'email'].map((field) => ({ [field]: contains(query.q) })),
    }),
  };
  const [items, total] = await Promise.all([
    prisma.consultationRequest.findMany({ where, include, orderBy: orderBy(query.sort), ...pagination(query) }),
    prisma.consultationRequest.count({ where }),
  ]);
  return { items: items.map(toRequest), total };
}

async function assertCourseExists(courseId) {
  if (courseId && !(await prisma.course.count({ where: { id: courseId } }))) {
    throw invalidField('courseId', 'Không tìm thấy khóa học.');
  }
}

export async function createRequest(data) {
  await assertCourseExists(data.courseId);
  return toRequest(await prisma.consultationRequest.create({ data, include }));
}

export async function deleteRequest(id) {
  const { count } = await prisma.consultationRequest.deleteMany({ where: { id } });
  if (!count) throw notFound('Không tìm thấy đăng ký học thử.');
}

export async function updateRequest(id, data) {
  await assertCourseExists(data.courseId);
  const { count } = await prisma.consultationRequest.updateMany({ where: { id }, data });
  if (!count) throw notFound('Không tìm thấy đăng ký học thử.');
  return toRequest(await prisma.consultationRequest.findUnique({ where: { id }, include }));
}
