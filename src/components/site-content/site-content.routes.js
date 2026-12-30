import { requireRole } from '../../libraries/access-policy.js';
import { createRouter, handle } from '../../libraries/http.js';
import { sendObject } from '../files/downloads.js';
import { receiveFile } from '../files/uploads.js';
import * as siteContent from './site-content.service.js';

export const publicSiteContentRoutes = createRouter();

publicSiteContentRoutes.get(
  '/public/site-content',
  handle(async (req, res) => {
    const sections = await siteContent.listSections();
    res.json({ data: Object.fromEntries(sections.map(({ key, content }) => [key, content])) });
  }),
);

publicSiteContentRoutes.get(
  '/public/site-images/:id',
  handle(async (req, res) => {
    await sendObject(req, res, { key: await siteContent.getImageKey(req.params.id), isPublic: true });
  }),
);

export const siteContentRoutes = createRouter();
const adminOnly = requireRole('admin');

siteContentRoutes.get(
  '/site-content',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await siteContent.listSections() });
  }),
);

siteContentRoutes.put(
  '/site-content/:key',
  adminOnly,
  handle(async (req, res) => {
    res.json({ data: await siteContent.saveSection(req.user, req.params.key, req.body) });
  }),
);

siteContentRoutes.delete(
  '/site-content/:key',
  adminOnly,
  handle(async (req, res) => {
    await siteContent.resetSection(req.params.key);
    res.status(204).end();
  }),
);

siteContentRoutes.post(
  '/site-images',
  adminOnly,
  handle(async (req, res) => {
    const data = await receiveFile(req, { folder: 'site', types: ['image'] }, ({ key }) => siteContent.createImage(key));
    res.status(201).json({ data });
  }),
);
