import { PrismaClient } from '@prisma/client';

// Cả phòng học có thể nộp bài cùng lúc: chờ kết nối thay vì báo lỗi sau 2 giây mặc định.
export const prisma = new PrismaClient({
  log: [],
  transactionOptions: { maxWait: 10_000, timeout: 20_000 },
});
