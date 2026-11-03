import dotenv from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

// Load .env configuration
dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().default(5001),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().default('postgresql://sanjais@localhost:5432/journal_db?schema=public'),
  STORAGE_DIR: z.string().default(path.resolve(process.cwd(), '../../storage')),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid backend environment configuration:', parsed.error.format());
  throw new Error('Invalid backend environment configuration');
}

export const env = parsed.data;
export type Env = z.infer<typeof envSchema>;
