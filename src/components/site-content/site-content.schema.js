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
const label = z.string().trim().max(200, 'Tối đa 200 ký tự.');
const image = z.union([z.enum(BUILT_IN_IMAGES), fields.id], 'Ảnh không hợp lệ.');
const optionalImage = z.union([z.literal(''), image], 'Ảnh không hợp lệ.');
const icon = z.enum(ICONS, 'Biểu tượng không hợp lệ.');
const optionalLink = z
  .string()
  .trim()
  .max(1000, 'Tối đa 1000 ký tự.')
  .regex(/^(https:\/\/[^\s/]+\.[^\s]+)?$/, 'Liên kết phải bắt đầu bằng https://');
// Trang trong website (/khoa-hoc), trang ngoài (https://), gọi điện (tel:) hoặc email (mailto:).
const LINK = /^(\/(?![/\\])\S*|https:\/\/[^\s/]+\.\S+|tel:\S+|mailto:\S+)$/;
const link = z.string().trim().max(1000, 'Tối đa 1000 ký tự.').regex(LINK, 'Liên kết phải bắt đầu bằng / hoặc https://');
const freeLink = z.union([z.literal(''), link], 'Liên kết phải bắt đầu bằng / hoặc https://');
const phone = z.string().trim().regex(/^(\+?[\d .-]{8,20})?$/, 'Số điện thoại không hợp lệ.');
const list = (item, max) => z.array(item).max(max, `Tối đa ${max} mục.`);
const lines = (max) => list(fields.name(200), max);
const iconCards = (max) => list(z.object({ icon, title, text }), max);
const buttons = (max) => list(z.object({ label: title, link }), max);
// Phần thêm sau là tùy chọn: thiếu thì Frontend dùng nội dung gốc, bản lưu cũ vẫn hợp lệ.
const added = (shape) => Object.fromEntries(Object.entries(shape).map(([name, schema]) => [name, schema.optional()]));
const seo = added({ seoTitle: label, seoText: text });
const hero = { title, lead: text, image: optionalImage, ...seo, ...added({ buttons: buttons(4) }) };
const sections = (...keys) =>
  added({
    sections: list(z.object({ key: z.enum(keys, 'Khối không hợp lệ.'), isVisible: z.boolean() }), keys.length)
      .refine((items) => new Set(items.map(({ key }) => key)).size === items.length, 'Khối bị lặp.'),
  });
const blocks = list(z.object({ title, text: z.string().trim().max(5000, 'Tối đa 5000 ký tự.'), image: optionalImage, link: freeLink, ...added({ linkLabel: label }) }), 20).default([]);
const cta = { ctaTitle: title, ctaText: text, ...added({ ctaButton: label, ctaLink: freeLink }) };

export const SECTIONS = {
  layout: z.object({
    menu: buttons(10),
    buttons: buttons(3),
    footerTitle: label,
    footerLinks: buttons(12),
    contactTitle: label,
    socialTitle: label,
    copyright: text,
  }),
  general: z.object({
    ...added({ siteName: title, facebookName: label }),
    logo: image,
    slogan: text,
    description: text,
    phone,
    email: z.union([z.literal(''), z.email().max(254)], 'Email không hợp lệ.'),
    address: label,
    mapUrl: optionalLink,
    facebook: optionalLink,
    hours: lines(7),
    branches: list(z.object({ name: title, address: title, phone, mapUrl: optionalLink }), 20).default([]),
    extras: list(z.object({ icon, title, text, link: optionalLink }), 20).default([]),
    ...cta,
  }),
  home: z.object({
    ...hero,
    highlight: label,
    strengths: list(z.object({ icon, title }), 8),
    concernsTitle: title,
    concernsLead: text,
    concerns: list(z.object({ icon, title, text, answer: text }), 12),
    programsTitle: title,
    programsLead: text,
    programs: list(z.object({ name: title, tagline: label, image: optionalImage, text, ...added({ link: freeLink }) }), 12),
    coursesTitle: title,
    featured: list(fields.id, 12).default([]),
    learningTitle: title,
    learningLead: text,
    learning: iconCards(12),
    ...added({ coursesButton: label, learningButtons: buttons(4) }),
    ...sections('strengths', 'concerns', 'programs', 'courses', 'learning', 'blocks', 'cta'),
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
    ...sections('story', 'values', 'blocks', 'cta'),
    blocks,
  }),
  courses: z.object({
    ...hero,
    ...added({
      searchLabel: title, searchButton: title, allLabel: title, moreLabel: label, emptyTitle: title, emptyText: text, notFoundTitle: title, notFoundText: text, trialLabel: label, loginLabel: label,
      audienceLabel: title, durationLabel: title, objectivesLabel: title, prerequisitesLabel: title, overviewLabel: title, outcomesTitle: title, outcomesLead: text,
      modulesTitle: title, modulesLead: text, outputLabel: title, afterTitle: title, foundationLabel: title, nextLabel: title,
    }),
    ...sections('list', 'blocks', 'cta'),
    blocks,
  }),
  path: z.object({
    ...hero,
    eyebrow: label,
    foundationTitle: title,
    foundationLead: text,
    foundationNote: text,
    ...added({ grades: list(z.object({ label: title, title, link: freeLink }), 12) }),
    skills: iconCards(12),
    tracksTitle: title,
    tracksLead: text,
    tracks: list(z.object({ name: title, image: optionalImage, courses: lines(20), text }), 12),
    suggestionsTitle: title,
    suggestionsLead: text,
    suggestions: list(z.object({ title, base: title, options: lines(20), text }), 12),
    reasonsTitle: title,
    reasons: iconCards(12),
    ...sections('foundation', 'tracks', 'suggestions', 'reasons', 'blocks', 'cta'),
    blocks,
    ...cta,
  }),
  activities: z.object({
    ...hero,
    eventsTitle: title,
    eventsLead: text,
    events: list(z.object({ date: title, title, image: optionalImage, text }), 50),
    ...added({ emptyTitle: title, emptyText: text }),
    ...sections('events', 'blocks', 'cta'),
    blocks,
    ...cta,
  }),
  contact: z.object({
    title,
    lead: text,
    ...seo,
    ...added({
      infoTitle: title, phoneLabel: title, emailLabel: title, hoursLabel: title, addressLabel: title, mapLabel: title,
      formTitle: title, formParent: title, formPhone: title, formStudent: title, formEmail: title, hasEmail: z.boolean(), formMessage: title, formPlaceholder: label, hasMessage: z.boolean(),
      submitLabel: title, doneTitle: title, doneText: text, againLabel: title,
    }),
    ...sections('contact', 'blocks'),
    blocks,
  }),
};
