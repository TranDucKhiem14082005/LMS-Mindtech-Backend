import { request as httpRequest } from 'node:http';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ORIGIN, assign, createCourse, createLesson, createUser, enroll, guest, opened, prisma, resetDatabaseHooks, server,
} from './helpers/api.js';
import { testEnv } from './helpers/env.js';

const TEST_ENV = testEnv(Number(process.env.VITEST_POOL_ID));
resetDatabaseHooks();

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(200, 1)]);
const MP4 = Buffer.concat([Buffer.from('00000018667479706d703432', 'hex'), Buffer.from(Array.from({ length: 9000 }, (_, i) => i % 251))]);
const zipWith = (...names) => Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(26), Buffer.from(names.join('\0'.repeat(5000)))]);
const DOCX = zipWith('[Content_Types].xml', 'word/document.xml');
const PDF = Buffer.from('%PDF-1.7\nnội dung tài liệu');

const s3 = new S3Client({
  endpoint: `http://${TEST_ENV.MINIO_ENDPOINT}:${TEST_ENV.MINIO_PORT}`,
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: TEST_ENV.MINIO_ACCESS_KEY, secretAccessKey: TEST_ENV.MINIO_SECRET_KEY },
});
async function objectKeys() {
  const keys = [];
  let token;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: TEST_ENV.MINIO_BUCKET, ContinuationToken: token }));
    keys.push(...(page.Contents ?? []).map((item) => item.Key));
    token = page.NextContinuationToken;
  } while (token);
  return keys.sort();
}

let admin, course, lesson, student;
beforeAll(async () => {
  admin = await createUser('admin');
  course = await createCourse({ isPublic: true });
  lesson = await createLesson(course, 1, opened);
  student = await createUser('student');
  await enroll(course, student);
});

const upload = (content, filename, fields = {}, target = lesson) => {
  const call = admin.api.post(`/lessons/${target.id}/assets`);
  for (const [name, value] of Object.entries(fields)) call.field(name, value);
  return call.attach('file', content, filename);
};
const contentOf = (asset, user = student) => user.api.get(`/assets/${asset.id}/content`).buffer(true).parse(binary);
const binary = (res, done) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

describe('tải lên', () => {
  it('nhận các loại hợp lệ, giữ tên tiếng Việt', async () => {
    const cases = [
      [PNG, 'ảnh robot.png', 'image', 'image/png'],
      [Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(50)]), 'a.JPG', 'image', 'image/jpeg'],
      [Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(50)]), 'a.gif', 'image', 'image/gif'],
      [Buffer.from(`RIFF0000WEBP${'x'.repeat(50)}`), 'a.webp', 'image', 'image/webp'],
      [MP4, 'a.mp4', 'video', 'video/mp4'],
      [Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.from('....webm....')]), 'a.webm', 'video', 'video/webm'],
      [PDF, 'a.pdf', 'document', 'application/pdf'],
      [DOCX, 'a.docx', 'document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
      [zipWith('[Content_Types].xml', 'ppt/presentation.xml'), 'a.pptx', 'document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
      [zipWith('[Content_Types].xml', 'xl/workbook.xml'), 'a.xlsx', 'document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
      [zipWith('a.txt'), 'a.zip', 'document', 'application/zip'],
    ];
    for (const [content, filename, type, mime] of cases) {
      const res = await upload(content, filename);
      expect([filename, res.status]).toEqual([filename, 201]);
      expect(res.body.data).toEqual({ id: expect.any(String), type, name: filename, mime, size: content.length, externalUrl: null });
    }
    expect((await upload(PNG, 'a.png', { name: 'Sơ đồ mạch' })).body.data.name).toBe('Sơ đồ mạch');
    const detail = await student.api.get(`/lessons/${lesson.id}`);
    expect(detail.body.data.assets).toHaveLength(12);
    expect(detail.text).not.toMatch(/objectKey|assets\/[0-9a-f-]+\./);
  });

  it('từ chối loại lạ và nội dung giả mạo, không để lại tệp trong MinIO', async () => {
    const before = await objectKeys();
    const cases = [
      [Buffer.from('<svg onload=alert(1)>'), 'a.svg'],
      [Buffer.from(`<html>${'x'.repeat(100)}`), 'a.png'],
      [Buffer.from(`<html>${'x'.repeat(9000)}`), 'a.mp4'],
      [PNG, 'a.pdf'],
      [PNG, 'khong-duoi'],
      [PNG, 'a.constructor'],
      [Buffer.alloc(0), 'a.png'],
      [zipWith('a.txt'), 'gia.docx'],
      [zipWith('[Content_Types].xml', 'xl/workbook.xml'), 'gia.docx'],
    ];
    for (const [content, filename] of cases) {
      const res = await upload(content, filename);
      expect([filename, res.status, res.body.error?.code]).toEqual([filename, 415, 'UNSUPPORTED_FILE']);
    }
    expect(await objectKeys()).toEqual(before);
  });

  it('ảnh quá 5 MB trả 413, cả khi không khai báo dung lượng', async () => {
    const before = await objectKeys();
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    const res = await upload(big, 'to.png');
    expect([res.status, res.body.error.code]).toEqual([413, 'FILE_TOO_LARGE']);
    const avatar = await admin.api.put(`/users/${student.id}/avatar`).attach('file', big, 'to.png');
    expect(avatar.status).toBe(413);
    const exact = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 - PNG.length)]);
    const allowed = await upload(exact, 'vua-du.png');
    expect(allowed.status).toBe(201);
    expect((await admin.api.delete(`/assets/${allowed.body.data.id}`)).status).toBe(204);
    expect(await objectKeys()).toEqual(before);
  });

  it('video lớn đi qua nhiều phần và tải về nguyên vẹn', async () => {
    const video = Buffer.concat([MP4, Buffer.alloc(13 * 1024 * 1024, 'abcdefg')]);
    const res = await upload(video, 'dai.mp4');
    expect(res.status).toBe(201);
    const download = await contentOf(res.body.data);
    expect(video.equals(download.body)).toBe(true);
  });

  it('DB lỗi hoặc dữ liệu kèm theo sai thì dọn tệp đã tải lên', async () => {
    const before = await objectKeys();
    expect((await upload(PNG, 'a.png', { name: 'x'.repeat(256) })).status).toBe(400);
    await prisma.$executeRaw`ALTER TABLE lesson_assets ADD CONSTRAINT chk_fail CHECK (name <> 'loi-db.png')`;
    const res = await upload(PNG, 'loi-db.png');
    await prisma.$executeRaw`ALTER TABLE lesson_assets DROP CONSTRAINT chk_fail`;
    expect([res.status, res.body.error.code]).toEqual([500, 'INTERNAL_ERROR']);
    expect(await objectKeys()).toEqual(before);
  });

  it('ngắt kết nối giữa chừng không để lại tệp và không làm sập API', async () => {
    const before = await objectKeys();
    await new Promise((resolve) => {
      const call = httpRequest({
        port: server.address().port,
        method: 'POST',
        path: `/api/v1/lessons/${lesson.id}/assets`,
        headers: { Origin: ORIGIN, Cookie: admin.cookie, 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': 5_000_000 },
      });
      call.on('error', () => {});
      call.on('close', resolve);
      call.write('--x\r\nContent-Disposition: form-data; name="file"; filename="a.mp4"\r\n\r\n');
      call.write(MP4, () => setTimeout(() => call.destroy(), 100));
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await objectKeys()).toEqual(before);
    expect((await admin.api.get('/me')).status).toBe(200);
  });

  it('thiếu tệp hoặc sai định dạng request trả 400', async () => {
    const path = `/lessons/${lesson.id}/assets`;
    expect((await admin.api.post(path).field('name', 'x')).status).toBe(400);
    expect((await admin.api.post(path).type('text').send('abc')).status).toBe(400);
    const two = await admin.api.post(path).attach('file', PNG, 'a.png').attach('file', PNG, 'b.png');
    expect(two.status).toBe(400);
  });

  it('link video chỉ nhận https', async () => {
    const post = (externalUrl) => admin.api.post(`/lessons/${lesson.id}/assets`, { type: 'video_link', externalUrl, name: 'Video' });
    const res = await post('https://www.youtube.com/watch?v=abc');
    expect([res.status, res.body.data.type, res.body.data.externalUrl]).toEqual([201, 'video_link', 'https://www.youtube.com/watch?v=abc']);
    for (const url of ['http://a.com', 'javascript:alert(1)', 'https://u:p@a.com', 'abc']) expect((await post(url)).status).toBe(400);
    expect((await student.api.get(`/assets/${res.body.data.id}/content`)).status).toBe(404);
  });
});

describe('tải về', () => {
  it('hỗ trợ Range để tua video', async () => {
    const { data } = (await upload(MP4, 'tua.mp4')).body;
    const get = (range) => contentOf(data).set('Range', range);
    const full = await contentOf(data);
    expect([full.status, full.headers['accept-ranges'], full.headers['content-type']]).toEqual([200, 'bytes', 'video/mp4']);
    expect(full.headers['x-content-type-options']).toBe('nosniff');
    expect(full.headers['cache-control']).toBe('private, no-cache');

    const size = MP4.length;
    for (const [range, start, end] of [['bytes=0-99', 0, 99], ['bytes=100-', 100, size - 1], ['bytes=-50', size - 50, size - 1], [`bytes=10-${size * 2}`, 10, size - 1]]) {
      const res = await get(range);
      expect([range, res.status, res.headers['content-range']]).toEqual([range, 206, `bytes ${start}-${end}/${size}`]);
      expect(res.headers['content-length']).toBe(String(end - start + 1));
      expect(MP4.subarray(start, end + 1).equals(res.body)).toBe(true);
    }
    const outside = await get(`bytes=${size}-`);
    expect([outside.status, outside.headers['content-range']]).toEqual([416, `bytes */${size}`]);
    expect((await get('bytes=abc')).status).toBe(200);
    expect((await get('bytes=0-9').set('If-Range', '"khac"')).status).toBe(200);

    const head = await student.api.head(`/assets/${data.id}/content`);
    expect([head.status, head.headers['content-length']]).toEqual([200, String(size)]);
    expect((await contentOf(data).set('If-None-Match', full.headers.etag)).status).toBe(304);
  });

  it('chỉ pdf, ảnh, video được mở trực tiếp; tên tiếng Việt an toàn trong header', async () => {
    const doc = (await upload(DOCX, 'x.docx', { name: 'Giáo án "bài 1"\r\nX: y' })).body.data;
    const disposition = (await contentOf(doc)).headers['content-disposition'];
    expect(disposition).toMatch(/^attachment; /);
    expect(disposition).toContain("filename*=UTF-8''Gi%C3%A1o%20%C3%A1n");
    expect(disposition).toMatch(/\.docx$/);
    const pdf = (await upload(PDF, 'tài liệu.pdf')).body.data;
    expect((await contentOf(pdf)).headers['content-disposition']).toMatch(/^inline; /);
  });

  it('link tệp theo đúng quyền xem bài', async () => {
    const closed = await createLesson(course, 2);
    const hiddenAsset = (await upload(PNG, 'a.png', {}, closed)).body.data;
    const asset = (await upload(PNG, 'a.png')).body.data;
    const [teacher, outsider, stranger] = [await createUser('teacher'), await createUser('teacher'), await createUser('student')];
    await assign(course, teacher);
    const status = async (user, item) => (await contentOf(item, user)).status;
    expect([await status(student, asset), await status(teacher, asset), await status(admin, asset)]).toEqual([200, 200, 200]);
    expect([await status(outsider, asset), await status(stranger, asset)]).toEqual([403, 403]);
    expect([await status(student, hiddenAsset), await status(teacher, hiddenAsset)]).toEqual([403, 200]);
    expect((await guest.get(`/assets/${asset.id}/content`)).status).toBe(401);
    const { etag } = (await contentOf(asset)).headers;
    await prisma.enrollment.updateMany({ where: { studentId: student.id }, data: { status: 'revoked' } });
    expect(await status(student, asset)).toBe(403);
    expect((await contentOf(asset).set('If-None-Match', etag)).status).toBe(403);
    await prisma.enrollment.updateMany({ where: { studentId: student.id }, data: { status: 'granted' } });
  });

  it('MinIO từ chối truy cập không có khóa', async () => {
    const [key] = await objectKeys();
    const res = await fetch(`http://${TEST_ENV.MINIO_ENDPOINT}:${TEST_ENV.MINIO_PORT}/${TEST_ENV.MINIO_BUCKET}/${key}`);
    expect(res.status).toBe(403);
  });

  it('xóa tệp thì xóa cả bản ghi và đối tượng', async () => {
    const before = await objectKeys();
    const asset = (await upload(PNG, 'xoa.png')).body.data;
    expect(await objectKeys()).toHaveLength(before.length + 1);
    expect((await admin.api.delete(`/assets/${asset.id}`)).status).toBe(204);
    expect(await objectKeys()).toEqual(before);
    expect((await admin.api.delete(`/assets/${asset.id}`)).status).toBe(404);
  });
});

describe('ảnh đại diện và ảnh khóa học', () => {
  it('avatar: admin tải lên, chỉ admin và chính người đó xem', async () => {
    const path = `/users/${student.id}/avatar`;
    expect((await student.api.get(path)).status).toBe(404);
    const before = await objectKeys();
    for (let round = 0; round < 2; round += 1) {
      const res = await admin.api.put(path).attach('file', PNG, 'a.png');
      expect([res.status, res.body.data.hasAvatar]).toEqual([200, true]);
    }
    expect(await objectKeys()).toHaveLength(before.length + 1);
    expect((await student.api.get(path)).headers['content-type']).toBe('image/png');
    expect((await admin.api.get(path)).status).toBe(200);
    expect((await (await createUser('teacher')).api.get(path)).status).toBe(403);
    expect((await admin.api.put(path).attach('file', PDF, 'a.pdf')).status).toBe(415);
  });

  it('thumbnail: theo quyền khóa, bản công khai chỉ khi khóa công khai', async () => {
    const res = await admin.api.put(`/courses/${course.id}/thumbnail`).attach('file', PNG, 'a.png');
    expect(res.body.data.hasThumbnail).toBe(true);
    expect((await student.api.get(`/courses/${course.id}/thumbnail`)).status).toBe(200);
    expect((await (await createUser('student')).api.get(`/courses/${course.id}/thumbnail`)).status).toBe(403);
    expect((await guest.get(`/public/courses/${course.id}/thumbnail`)).status).toBe(200);
    await admin.api.patch(`/courses/${course.id}`, { isPublic: false });
    expect((await guest.get(`/public/courses/${course.id}/thumbnail`)).status).toBe(404);
  });
});
