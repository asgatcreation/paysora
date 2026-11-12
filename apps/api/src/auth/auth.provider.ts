import { Logger, type Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MailService } from '../mail/mail.service.js';
import { AUTH } from './auth.types.js';

const SESSION_LIFETIME_SECONDS = 60 * 60 * 24 * 7; // 7 days
const OTP_LIFETIME_SECONDS = 60 * 10; // 10 minutes

/**
 * Builds the Better Auth instance.
 *
 * Plugins and configuration are deliberately all in this one function, so the
 * whole authentication surface — password rules, session lifetime, cookie
 * attributes, one-time codes, TOTP — can be reviewed in a single place.
 *
 * The return type is inferred rather than annotated: Better Auth's type is
 * generic over the options given to it, so writing `Promise<Auth>` widens it
 * to the library defaults and no longer matches the real instance.
 */
export async function createAuth(
  config: ConfigService<Env, true>,
  prisma: PrismaService,
  mail: MailService,
) {
  const logger = new Logger('Auth');

  const [{ betterAuth }, { prismaAdapter }, { emailOTP }, { twoFactor }] = await Promise.all([
    import('better-auth'),
    import('better-auth/adapters/prisma'),
    import('better-auth/plugins/email-otp'),
    import('better-auth/plugins/two-factor'),
  ]);

  const googleClientId = config.get('GOOGLE_CLIENT_ID', { infer: true });
  const googleClientSecret = config.get('GOOGLE_CLIENT_SECRET', { infer: true });
  const googleEnabled = Boolean(googleClientId && googleClientSecret);

  if (!googleEnabled) {
    logger.warn('Google sign-in is disabled: GOOGLE_CLIENT_ID/SECRET are not set.');
  }

  return betterAuth({
    appName: 'Paysora',
    secret: config.get('BETTER_AUTH_SECRET', { infer: true }),
    baseURL: config.get('BETTER_AUTH_URL', { infer: true }),
    basePath: '/api/auth',

    database: prismaAdapter(prisma.client, { provider: 'postgresql' }),

    // The web app runs on a different origin from the API, so it has to be
    // trusted explicitly for cookies and CSRF checks.
    trustedOrigins: [config.get('WEB_URL', { infer: true })],

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      // Email ownership is proved by the one-time code flow rather than by a
      // separate verification link, so this stays off.
      requireEmailVerification: false,
    },

    ...(googleEnabled
      ? {
          socialProviders: {
            google: {
              clientId: googleClientId as string,
              clientSecret: googleClientSecret as string,
            },
          },
        }
      : {}),

    session: {
      expiresIn: SESSION_LIFETIME_SECONDS,
      updateAge: 60 * 60 * 24,
    },

    advanced: {
      defaultCookieAttributes: {
        sameSite: 'lax',
        secure: config.get('NODE_ENV', { infer: true }) === 'production',
      },
    },

    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: OTP_LIFETIME_SECONDS,
        async sendVerificationOTP({ email, otp, type }) {
          const subject =
            type === 'sign-in' ? 'Your Paysora sign-in code' : 'Your Paysora verification code';
          await mail.send({
            to: email,
            subject,
            text:
              `Your Paysora code is ${otp}\n\n` +
              `It expires in 10 minutes. If you did not request it, you can ignore this email.`,
          });
        },
      }),
      twoFactor({
        issuer: 'Paysora',
      }),
    ],
  });
}

/** The configured Better Auth instance, with its real inferred type. */
export type Auth = Awaited<ReturnType<typeof createAuth>>;

export const authProvider: Provider = {
  provide: AUTH,
  inject: [ConfigService, PrismaService, MailService],
  useFactory: createAuth,
};
