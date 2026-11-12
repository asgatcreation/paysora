import { z } from 'zod';

/**
 * Environment validation.
 *
 * The API refuses to boot on a bad or missing variable rather than failing
 * later on the first request. For a service that handles money, a loud crash
 * at startup is far better than a half-configured process accepting traffic.
 */

const url = (fallback?: string) => {
  const base = z.string().refine((value) => /^https?:\/\/.+/.test(value), {
    message: 'must be an http(s) URL',
  });
  return fallback === undefined ? base : base.default(fallback);
};

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  API_PORT: z.coerce.number().int().positive().default(3101),
  WEB_URL: url('http://localhost:3100'),
  API_URL: url('http://localhost:3101'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().optional(),

  // Generate with: openssl rand -base64 32
  BETTER_AUTH_SECRET: z
    .string()
    .min(
      32,
      'BETTER_AUTH_SECRET must be at least 32 characters. Generate one with: openssl rand -base64 32',
    ),
  BETTER_AUTH_URL: url('http://localhost:3101'),

  // Optional: Google sign-in is only registered when both are present.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),

  // Optional: without it, development logs one-time codes instead of sending them.
  BREVO_API_KEY: z.string().optional(),
  EMAIL_FROM_ADDRESS: z.string().optional(),
  EMAIL_FROM_NAME: z.string().optional(),

  SENTRY_DSN: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(
      `Invalid environment configuration:\n${problems}\n\n` +
        `Copy .env.example to .env and fill in the missing values.`,
    );
  }

  return result.data;
}

export const isProduction = (env: Env): boolean => env.NODE_ENV === 'production';
export const isDevelopment = (env: Env): boolean => env.NODE_ENV === 'development';
