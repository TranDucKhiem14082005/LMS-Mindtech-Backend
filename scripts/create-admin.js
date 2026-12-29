import { z } from 'zod';
import { hashPassword, passwordSchema } from '../src/components/auth/passwords.js';
import { prisma } from '../src/libraries/prisma.js';

const schema = z
  .object({
    ADMIN_FULL_NAME: z.string().trim().min(1).max(120).default('Quản trị viên'),
    ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email()).optional(),
    ADMIN_USERNAME: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{3,50}$/)
      .optional(),
    ADMIN_PASSWORD: passwordSchema,
  })
  .refine((value) => value.ADMIN_EMAIL || value.ADMIN_USERNAME, {
    path: ['ADMIN_USERNAME'],
    message: 'Cần ADMIN_EMAIL hoặc ADMIN_USERNAME.',
  });

async function main() {
  const result = schema.safeParse(process.env);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => `  - ${issue.path[0]}: ${issue.message}`);
    throw new Error(`Thiếu hoặc sai biến môi trường:\n${lines.join('\n')}`);
  }
  const { ADMIN_FULL_NAME, ADMIN_EMAIL, ADMIN_USERNAME, ADMIN_PASSWORD } = result.data;
  try {
    await prisma.user.create({
      data: {
        fullName: ADMIN_FULL_NAME,
        email: ADMIN_EMAIL,
        username: ADMIN_USERNAME,
        role: 'admin',
        passwordHash: await hashPassword(ADMIN_PASSWORD),
      },
    });
  } catch (error) {
    throw error.code === 'P2002' ? new Error('Email hoặc tên đăng nhập đã tồn tại, không thay đổi gì.') : error;
  }
  console.log(`Đã tạo Admin ${ADMIN_USERNAME ?? ADMIN_EMAIL}.`);
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
