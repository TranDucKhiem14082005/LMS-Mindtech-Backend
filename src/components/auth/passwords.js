import bcrypt from 'bcrypt';
import { z } from 'zod';
import { config } from '../../config/index.js';

const byteLength = (value) => Buffer.byteLength(value, 'utf8');
const dummyHash = bcrypt.hashSync('dummy-password', config.bcryptRounds);

export const passwordSchema = z
  .string()
  .refine((value) => byteLength(value) >= 8 && byteLength(value) <= 72, 'Mật khẩu phải dài từ 8 đến 72 byte.');

export const hashPassword = (password) => bcrypt.hash(password, config.bcryptRounds);

// bcrypt bỏ qua phần sau byte 72, nên mật khẩu quá dài phải bị coi là sai.
export async function verifyPassword(password, hash) {
  const matches = await bcrypt.compare(password, hash ?? dummyHash);
  return matches && hash !== undefined && byteLength(password) <= 72;
}
