import { z } from 'zod';
import { fields } from '../../libraries/http.js';

// Ảnh có sẵn trong bộ giao diện của Frontend; ảnh Admin tải lên dùng id của site_images.
const BUILT_IN_IMAGES = ['about', '3d', 'ai', 'app', 'coding', 'design', 'digital', 'robotics', 'workshop', 'hero', 'logo'];
const ICONS = [
  'users', 'heart', 'route', 'hammer', 'game', 'compass', 'idea', 'book', 'play', 'checklist', 'brain', 'code', 'graduation',
  'chat', 'rocket', 'search', 'shield', 'sparkles', 'presentation', 'target', 'robot', 'star', 'trophy', 'computer', 'palette',
  'phone', 'mail', 'map', 'clock', 'globe', 'link',
];

const title = fields.name(200);
const text = z.string().trim().max(2000, 'Tối đa 2000 ký tự.');
const image = z.union([z.enum(BUILT_IN_IMAGES), fields.id], 'Ảnh không hợp lệ.');
const icon = z.enum(ICONS, 'Biểu tượng không hợp lệ.');
const link = z
  .string()
  .trim()
  .max(1000, 'Tối đa 1000 ký tự.')
  .regex(/^https:\/\/[^\s/]+\.[^\s]+$/, 'Liên kết phải bắt đầu bằng https://');
const optionalLink = z
  .string()
  .trim()
  .max(1000, 'Tối đa 1000 ký tự.')
  .regex(/^(https:\/\/[^\s/]+\.[^\s]+)?$/, 'Liên kết phải bắt đầu bằng https://');
const list = (item, max) => z.array(item).max(max, `Tối đa ${max} mục.`);
const lines = (max) => list(fields.name(200), max);
const iconCards = (max) => list(z.object({ icon, title, text }), max);
const hero = { title, lead: text, image };
// Phần thêm sau nên có giá trị mặc định, bản lưu cũ vẫn hợp lệ.
const blocks = list(z.object({ title, text: z.string().trim().max(5000, 'Tối đa 5000 ký tự.'), image: z.union([z.literal(''), image], 'Ảnh không hợp lệ.'), link: optionalLink }), 20).default([]);
const cta = { ctaTitle: title, ctaText: text };

export const SECTIONS = {
  general: z.object({
    logo: image,
    slogan: text,
    description: text,
    phone: z.string().trim().regex(/^\+?[\d .-]{8,20}$/, 'Số điện thoại không hợp lệ.'),
    email: z.email('Email không hợp lệ.').max(254),
    address: title,
    mapUrl: link,
    facebook: link,
    hours: lines(7),
    branches: list(z.object({ name: title, address: title, phone: z.string().trim().regex(/^(\+?[\d .-]{8,20})?$/, 'Số điện thoại không hợp lệ.'), mapUrl: optionalLink }), 20).default([]),
    extras: list(z.object({ icon, title, text, link: optionalLink }), 20).default([]),
    ...cta,
  }),
  home: z.object({
    title,
    highlight: z.string().trim().max(200, 'Tối đa 200 ký tự.'),
    lead: text,
    image,
    strengths: list(z.object({ icon, title }), 8),
    concernsTitle: title,
    concernsLead: text,
    concerns: list(z.object({ icon, title, text, answer: text }), 12),
    programsTitle: title,
    programsLead: text,
    programs: list(z.object({ name: title, tagline: z.string().trim().max(200, 'Tối đa 200 ký tự.'), image, text }), 12),
    coursesTitle: title,
    featured: list(fields.id, 12).default([]),
    learningTitle: title,
    learningLead: text,
    learning: iconCards(12),
    blocks,
  }),
  about: z.object({
    ...hero,
    storyTitle: title,
    storyLead: text,
    story: z.string().trim().max(20_000, 'Tối đa 20000 ký tự.'),
    quote: text,
    valuesTitle: title,
    values: list(z.object({ icon, title }), 12),
    blocks,
  }),
  courses: z.object({ ...hero, blocks }),
  path: z.object({
    ...hero,
    eyebrow: z.string().trim().max(200, 'Tối đa 200 ký tự.'),
    foundationTitle: title,
    foundationLead: text,
    foundationNote: text,
    skills: iconCards(12),
    tracksTitle: title,
    tracksLead: text,
    tracks: list(z.object({ name: title, image, courses: lines(20), text }), 12),
    suggestionsTitle: title,
    suggestionsLead: text,
    suggestions: list(z.object({ title, base: title, options: lines(20), text }), 12),
    reasonsTitle: title,
    reasons: iconCards(12),
    blocks,
    ...cta,
  }),
  activities: z.object({
    ...hero,
    eventsTitle: title,
    eventsLead: text,
    events: list(z.object({ date: title, title, image, text }), 50),
    blocks,
    ...cta,
  }),
  contact: z.object({ title, lead: text, blocks }),
};
