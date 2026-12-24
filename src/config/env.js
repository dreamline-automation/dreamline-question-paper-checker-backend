import { z } from 'zod';

const optional = z.string().trim().optional().transform((v) => v || undefined);
const models = (names) => z.string().default(names)
  .transform((v) => v.split(',').map((m) => m.trim()).filter(Boolean))
  .pipe(z.array(z.string()).min(1, 'needs at least one name'));
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: optional, // set to 127.0.0.1 when only a program on this computer may reach the app
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://'),
  SIGNUP_SECRET: z.string().min(12, 'must have at least 12 characters'),
  ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email('must be a valid email')),
  APP_ORIGIN: z.url('must be a web address').transform((u) => new URL(u).origin),
  ANTHROPIC_API_KEY: optional,
  CHECK_MODELS: models('claude-sonnet-5-6,claude-opus-5-6'), // question paper and answer key
  MARK_MODELS: models('claude-haiku-5-5,claude-sonnet-5-6'), // every student's answers
  MONTHLY_LIMIT_USD: z.coerce.number().positive().default(25),
  GOOGLE_SHEET_ID: optional,
  GOOGLE_SERVICE_ACCOUNT_EMAIL: optional,
  GOOGLE_PRIVATE_KEY: optional,
  STORAGE_LIMIT_MB: z.coerce.number().positive().default(400),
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
