import { notFound } from '../../libraries/errors.js';
import { createRouter, handle, listQuery, pagination, parse, sendPage } from '../../libraries/http.js';
import { prisma } from '../../libraries/prisma.js';
import { COURSE_SORTS, courseOrderBy } from '../courses/course-order.js';
import { getCourseStats } from '../courses/courses.repository.js';
import { searchFilter } from '../courses/courses.service.js';
import { sendObject } from '../files/downloads.js';

const PUBLIC_SCOPE = { status: 'active', isPublic: true };
const listParams = listQuery({}, COURSE_SORTS);
const include = { program: { select: { name: true } } };

async function toPublicCourses(courses) {
  const statsOf = await getCourseStats(courses.map((course) => course.id));
  return courses.map((course) => ({
    id: course.id,
    code: course.code,
    name: course.name,
    category: course.program?.name ?? null,
    level: course.level,
    gradeFrom: course.gradeFrom,
    gradeTo: course.gradeTo,
    description: course.description,
    objectives: course.objectives,
    audience: course.audience,
    prerequisites: course.prerequisites,
    overview: course.overview,
    sessionCount: course.sessionCount,
    sessionMinutes: course.sessionMinutes,
    hasThumbnail: Boolean(course.thumbnailKey),
    lessonCount: statsOf(course.id).lessonCount,
  }));
}

async function findPublicCourse(id) {
  const course = await prisma.course.findFirst({ where: { id, ...PUBLIC_SCOPE }, include });
  if (!course) throw notFound('Không tìm thấy khóa học.');
  return course;
}

export const publicRoutes = createRouter();

publicRoutes.get(
  '/public/courses',
  handle(async (req, res) => {
    const query = parse(listParams, req.query);
    const where = { ...PUBLIC_SCOPE, ...searchFilter(query.q) };
    const [courses, total] = await Promise.all([
      prisma.course.findMany({ where, include, orderBy: courseOrderBy(query.sort), ...pagination(query) }),
      prisma.course.count({ where }),
    ]);
    sendPage(res, query, { items: await toPublicCourses(courses), total });
  }),
);

publicRoutes.get(
  '/public/courses/:id',
  handle(async (req, res) => {
    const course = await findPublicCourse(req.params.id);
    const [data] = await toPublicCourses([course]);
    res.json({ data: { ...data, curriculum: course.curriculum } });
  }),
);

publicRoutes.get(
  '/public/courses/:id/thumbnail',
  handle(async (req, res) => {
    const course = await findPublicCourse(req.params.id);
    await sendObject(req, res, { key: course.thumbnailKey, isPublic: true });
  }),
);
