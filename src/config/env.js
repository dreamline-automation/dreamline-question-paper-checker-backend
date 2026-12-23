import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://'),
  SIGNUP_SECRET: z.string().min(12, 'must have at least 12 characters'),
  ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email('must be a valid email')),
  APP_ORIGIN: z.url('must be a web address').transform((u) => new URL(u).origin),
  FILE_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
});

export function loadEnv(source = process.env) {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    // Print names and reasons only, never the values.
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Some settings in the .env file are missing or wrong:\n${lines.join('\n')}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production' && !env.APP_ORIGIN.startsWith('https://')) {
    throw new Error('APP_ORIGIN must start with https:// on the live server.');
  }
  return env;
}
