import { beforeAll, beforeEach, expect, it } from 'vitest';
import { MISSING_ID, createUser, guest, prisma, resetDatabaseHooks } from './helpers/api.js';

resetDatabaseHooks();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const contact = { title: 'Liên hệ', lead: 'Chào bạn' };
const courses = { title: 'Khóa học', lead: '', image: 'coding' };
const general = {
  logo: 'logo', slogan: '', description: '', phone: '0384 172 272', email: 'a@example.com', address: 'Nha Trang',
  mapUrl: 'https://maps.example.com/a', facebook: 'https://www.facebook.com/x', hours: ['Thứ 2: 14h - 21h'], ctaTitle: 'Tư vấn', ctaText: '',
};
let admin;
beforeAll(async () => {
  admin = await createUser('admin');
});
beforeEach(async () => {
  await prisma.siteSection.deleteMany();
  await prisma.siteImage.deleteMany();
});
const upload = async () => (await admin.api.post('/site-images').attach('file', PNG, 'a.png')).body.data.id;
const publicContent = async () => (await guest.get('/public/site-content')).body.data;
const fieldsOf = ({ status, body }) => [status, body.error?.details?.map(({ field }) => field)];

it('chỉ Admin được sửa; khách chỉ đọc nội dung công khai', async () => {
  for (const [role, status] of [['teacher', 403], ['student', 403]]) {
    const { api } = await createUser(role);
    expect((await api.get('/site-content')).status).toBe(status);
    expect((await api.put('/site-content/contact', contact)).status).toBe(status);
    expect((await api.delete('/site-content/contact')).status).toBe(status);
    expect((await api.post('/site-images').attach('file', PNG, 'a.png')).status).toBe(status);
  }
  expect((await guest.put('/site-content/contact', contact)).status).toBe(401);
  expect(await publicContent()).toEqual({});
});

it('lưu, đọc công khai và khôi phục nội dung gốc', async () => {
  const saved = await admin.api.put('/site-content/contact', { ...contact, title: ' Liên hệ ', extra: 'x' });
  expect([saved.status, saved.body.data]).toEqual([
    200, { key: 'contact', content: { ...contact, blocks: [] }, updatedAt: expect.any(String), updatedBy: { id: admin.id, fullName: admin.fullName } },
  ]);
  expect((await admin.api.get('/site-content')).body.data).toEqual([saved.body.data]);
  expect(await publicContent()).toEqual({ contact: { ...contact, blocks: [] } });
  expect((await admin.api.delete('/site-content/contact')).status).toBe(204);
  expect((await admin.api.delete('/site-content/contact')).status).toBe(204);
  expect(await publicContent()).toEqual({});
});

it('từ chối phần lạ, trường sai và liên kết không phải https', async () => {
  for (const key of ['khong-co', 'constructor']) expect((await admin.api.put(`/site-content/${key}`, contact)).status).toBe(404);
  expect(fieldsOf(await admin.api.put('/site-content/contact', { title: ' ', lead: 'x'.repeat(2001) }))).toEqual([400, ['title', 'lead']]);
  expect((await admin.api.put('/site-content/general', general)).status).toBe(200);
  for (const link of ['javascript:alert(1)', 'http://a.vn', 'https://']) {
    expect(fieldsOf(await admin.api.put('/site-content/general', { ...general, facebook: link }))).toEqual([400, ['facebook']]);
  }
  expect(fieldsOf(await admin.api.put('/site-content/general', { ...general, hours: ['ok', ''], phone: 'abc' }))).toEqual([400, ['phone', 'hours.1']]);
  expect(fieldsOf(await admin.api.put('/site-content/courses', { ...courses, image: '../x' }))).toEqual([400, ['image']]);
});

it('nút, menu, ẩn hiện khối: nhận trang trong website và trang ngoài, từ chối liên kết nguy hiểm và khối lạ', async () => {
  const save = (key, body) => admin.api.put(`/site-content/${key}`, body);
  const layout = { menu: [{ label: 'Khóa học', link: '/khoa-hoc' }], buttons: [{ label: 'Gọi', link: 'tel:0384172272' }], footerTitle: '', footerLinks: [{ label: 'Web', link: 'https://a.vn' }], contactTitle: '', socialTitle: '', copyright: '' };
  expect((await save('layout', layout)).body.data.content).toEqual(layout);
  for (const link of ['javascript:alert(1)', '//a.vn', '/\\a.vn', 'khoa-hoc', '']) {
    expect(fieldsOf(await save('layout', { ...layout, menu: [{ label: 'A', link }] }))).toEqual([400, ['menu.0.link']]);
  }
  const sections = [{ key: 'blocks', isVisible: true }, { key: 'contact', isVisible: false }];
  expect((await save('contact', { ...contact, sections, hasEmail: false })).body.data.content).toEqual({ ...contact, sections, hasEmail: false, blocks: [] });
  expect(fieldsOf(await save('contact', { ...contact, sections: [{ key: 'story', isVisible: true }] }))).toEqual([400, ['sections.0.key']]);
  expect(fieldsOf(await save('contact', { ...contact, sections: [sections[0], sections[0]] }))).toEqual([400, ['sections']]);
  const empty = { ...general, phone: '', email: '', address: '', mapUrl: '', facebook: '' };
  expect((await save('general', empty)).status).toBe(200);
  expect(fieldsOf(await save('general', { ...general, email: 'abc' }))).toEqual([400, ['email']]);
  expect((await save('courses', { ...courses, image: '' })).status).toBe(200);
});

it('ảnh: khách xem được, ảnh không tồn tại bị từ chối, ảnh bỏ không được dọn sau một ngày', async () => {
  const [used, stale, fresh] = [await upload(), await upload(), await upload()];
  const image = await guest.get(`/public/site-images/${used}`);
  expect([image.status, image.headers['content-type']]).toEqual([200, 'image/png']);
  expect((await guest.get(`/public/site-images/${MISSING_ID}`)).status).toBe(404);
  expect((await admin.api.post('/site-images').attach('file', Buffer.from('<svg/>'), 'a.svg')).status).toBe(415);
  expect(fieldsOf(await admin.api.put('/site-content/courses', { ...courses, image: MISSING_ID }))).toEqual([400, ['image']]);

  await prisma.siteImage.updateMany({ where: { id: { in: [used, stale] } }, data: { createdAt: new Date(Date.now() - 2 * 864e5) } });
  expect((await admin.api.put('/site-content/courses', { ...courses, image: used })).status).toBe(200);
  const statusOf = async (id) => (await guest.get(`/public/site-images/${id}`)).status;
  expect([await statusOf(used), await statusOf(stale), await statusOf(fresh)]).toEqual([200, 404, 200]);
  await admin.api.delete('/site-content/courses');
  expect(await statusOf(used)).toBe(404);
});

it('cơ sở, thông tin bổ sung, khối nội dung và khóa nổi bật: trường tùy chọn để trống được, sai thì báo đúng chỗ', async () => {
  const branch = { name: 'Cơ sở 2', address: '1 Trần Phú', phone: '', mapUrl: '' };
  const extra = { icon: 'phone', title: 'Zalo', text: '', link: '' };
  const block = { title: 'Gửi xe', text: '', image: '', link: '' };
  const save = (key, body) => admin.api.put(`/site-content/${key}`, body);
  const saved = await save('general', { ...general, branches: [branch], extras: [extra] });
  expect([saved.status, saved.body.data.content.branches, saved.body.data.content.extras]).toEqual([200, [branch], [extra]]);
  expect(fieldsOf(await save('general', { ...general, branches: [{ ...branch, address: '', phone: 'abc' }], extras: [{ ...extra, link: 'javascript:alert(1)' }] }))).toEqual([
    400, ['branches.0.address', 'branches.0.phone', 'extras.0.link'],
  ]);
  const image = await upload();
  await prisma.siteImage.updateMany({ data: { createdAt: new Date(Date.now() - 2 * 864e5) } });
  expect((await save('contact', { ...contact, blocks: [block, { ...block, image, link: 'https://a.vn/x' }] })).status).toBe(200);
  expect((await guest.get(`/public/site-images/${image}`)).status).toBe(200);
  expect(fieldsOf(await save('contact', { ...contact, blocks: [{ ...block, image: MISSING_ID }] }))).toEqual([400, ['blocks.0.image']]);
  const home = {
    title: 'A', highlight: '', lead: '', image: 'hero', strengths: [], concernsTitle: 'A', concernsLead: '', concerns: [], programsTitle: 'A', programsLead: '', programs: [],
    coursesTitle: 'A', learningTitle: 'A', learningLead: '', learning: [],
  };
  expect((await save('home', { ...home, featured: [MISSING_ID] })).body.data.content.featured).toEqual([MISSING_ID]);
  expect(fieldsOf(await save('home', { ...home, featured: ['x'] }))).toEqual([400, ['featured.0']]);
});
