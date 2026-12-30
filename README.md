# LMS MindTech - Backend

API cho MindTech Robotics LMS: Node.js 20, Express 4, Prisma 5, PostgreSQL 16, Redis 7, MinIO.

## Cài đặt

Cần Node.js 20 và các dịch vụ dev trong repo `LMS-Mindtech-Infra`.

```bash
npm ci
cp .env.example .env
npm run migrate
npm run seed
npm run dev        # http://localhost:4000, kiểm tra tại /health
```

Tài khoản mẫu: `admin`, `giaovien`, `giaovien2`, `hocsinh`, `hocsinh2`, `hocsinh3`. Mật khẩu là `SEED_PASSWORD` trong `.env`.

Dữ liệu thử của `npm run demo-data`: giáo viên `demo.gv001` đến `demo.gv012`, học sinh `demo.hs001` đến `demo.hs120` (ba em cuối bị khóa), mật khẩu cũng là `SEED_PASSWORD`. Khóa thử có mã `DEMO-*`; khóa thật chỉ được thêm lớp và học sinh.
Đừng sửa code khi lệnh đang chạy vì `npm run dev` sẽ khởi động lại server. Muốn chắc chắn, mở server khác: `PORT=4100 npm start`, rồi chạy với `DEMO_API_URL=http://localhost:4100`.

## Lệnh

| Lệnh | Việc |
|---|---|
| `npm run dev` / `npm start` | Chạy API, có hoặc không tự khởi động lại |
| `npm run migrate` | Áp dụng migration |
| `npm run migrate:dev` | Tạo migration mới sau khi sửa `schema.prisma` |
| `npm run seed` | Tạo dữ liệu mẫu, không ghi đè dữ liệu đã có |
| `npm run import-catalog` | Thêm chương trình và khóa học của mindtech.edu.vn; khóa đã có thì giữ nội dung, chỉ bổ sung phân loại và khung chương trình còn trống; khóa chưa có bài học thì tạo lộ trình theo nhóm buổi |
| `npm run demo-data` | Tạo nhiều dữ liệu thử bằng cách gọi API như người dùng thật; cần server đang chạy, mất 3-5 phút |
| `npm run demo-data:clean` | Liệt kê dữ liệu thử; thêm `-- --yes` để xóa, không đụng dữ liệu khác |
| `npm run create-admin` | Tạo Admin từ `ADMIN_PASSWORD` và `ADMIN_USERNAME` hoặc `ADMIN_EMAIL` (thêm `ADMIN_FULL_NAME` nếu cần) |
| `npm test` | Test tích hợp với PostgreSQL, Redis, MinIO thật |
| `npm run lint` | ESLint |

Test tự tạo database `lms_test*`, Redis db 12-15 và bucket `lms-test-*`; không đụng tới `lms_development`.

## Cấu trúc

- `src/components/<miền>/`: route, service, repository theo từng miền nghiệp vụ.
- `src/libraries/access-policy.js`: nơi duy nhất quyết định vai trò, quyền khóa học, quyền soạn câu hỏi và trạng thái bài.
- `src/components/quizzes/question-types.js`: quy tắc soạn, chấm và lưu bản chụp của từng loại câu hỏi. Ảnh câu hỏi đã có trong lượt làm bài thì không bị xóa khỏi MinIO.
- `src/components/audit-logs/`: nhật ký thao tác, ghi trong cùng transaction với thao tác.
- `src/config/`: đọc và kiểm tra biến môi trường. Thiếu biến thì app dừng và nêu tên biến.
- `prisma/`: schema, migration, seed.

## Triển khai

`docker build -t lms-mindtech/api .`, chạy `npm run migrate` trước khi khởi động API.
Đứng sau Nginx thì đặt `TRUST_PROXY=1`. Mọi request ghi phải có `Origin` nằm trong `APP_ORIGINS`.
