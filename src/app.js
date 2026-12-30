import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
// Đứng trước mọi module dùng Prisma: Prisma Client tự nạp .env, sẽ che mất biến môi trường còn thiếu.
import { config } from './config/index.js';
import { auditLogsRoutes } from './components/audit-logs/audit-logs.routes.js';
import { authenticate } from './components/auth/auth.middleware.js';
import { authRoutes } from './components/auth/auth.routes.js';
import { classesRoutes } from './components/classes/classes.routes.js';
import { consultationsRoutes, publicConsultationsRoutes } from './components/consultations/consultations.routes.js';
import { courseTeachersRoutes } from './components/course-teachers/course-teachers.routes.js';
import { coursesRoutes } from './components/courses/courses.routes.js';
import { dashboardsRoutes } from './components/dashboards/dashboards.routes.js';
import { enrollmentsRoutes } from './components/enrollments/enrollments.routes.js';
import { assetsRoutes } from './components/files/assets.routes.js';
import { healthRoutes } from './components/health/health.routes.js';
import { lessonsRoutes } from './components/lessons/lessons.routes.js';
import { notificationsRoutes } from './components/notifications/notifications.routes.js';
import { profileRoutes } from './components/profile/profile.routes.js';
import { programsRoutes } from './components/programs/programs.routes.js';
import { progressRoutes } from './components/progress/progress.routes.js';
import { publicRoutes } from './components/public/public.routes.js';
import { quizzesRoutes } from './components/quizzes/quizzes.routes.js';
import { schedulesRoutes } from './components/schedules/schedules.routes.js';
import { publicSiteContentRoutes, siteContentRoutes } from './components/site-content/site-content.routes.js';
import { usersRoutes } from './components/users/users.routes.js';
import { errorHandler, notFoundHandler } from './libraries/errors.js';
import { jsonReviver } from './libraries/http.js';
import { requestLogger } from './libraries/logger.js';
import { checkOrigin } from './libraries/origin-check.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.set('query parser', 'simple');
  app.set('etag', false);

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(healthRoutes);
  app.use(requestLogger);
  app.use(cors({ origin: config.appOrigins, credentials: true, maxAge: 600 }));
  app.use(checkOrigin);
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '2mb', reviver: jsonReviver }));

  app.use(
    '/api/v1',
    publicRoutes,
    publicConsultationsRoutes,
    publicSiteContentRoutes,
    authRoutes,
    authenticate,
    profileRoutes,
    notificationsRoutes,
    usersRoutes,
    programsRoutes,
    coursesRoutes,
    classesRoutes,
    schedulesRoutes,
    lessonsRoutes,
    assetsRoutes,
    courseTeachersRoutes,
    enrollmentsRoutes,
    consultationsRoutes,
    quizzesRoutes,
    progressRoutes,
    auditLogsRoutes,
    dashboardsRoutes,
    siteContentRoutes,
  );

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
