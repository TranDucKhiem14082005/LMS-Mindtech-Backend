import { createRouter, handle } from '../../libraries/http.js';
import { getDashboard } from './dashboards.service.js';

export const dashboardsRoutes = createRouter();

dashboardsRoutes.get(
  '/dashboard',
  handle(async (req, res) => {
    res.json({ data: await getDashboard(req.user) });
  }),
);
