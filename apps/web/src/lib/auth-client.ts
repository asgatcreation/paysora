'use client';

import { emailOTPClient, twoFactorClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';

/**
 * The Better Auth browser client.
 *
 * It talks to the API on its own origin (port 3101 in development), so every
 * request must carry cookies. The two are same-site on localhost, which is why
 * the session cookie survives the hop.
 *
 * The plugins here mirror the server's exactly. If they drift, the client will
 * call endpoints that do not exist.
 */
export const authClient = createAuthClient({
  baseURL: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3101',
  basePath: '/api/auth',
  fetchOptions: { credentials: 'include' },
  plugins: [emailOTPClient(), twoFactorClient()],
});

export const { signIn, signOut, signUp, useSession, emailOtp, twoFactor } = authClient;

/** Pulls a message out of whatever Better Auth returned, if it failed. */
function failureMessage(outcome: unknown): string | undefined {
  if (outcome === null || typeof outcome !== 'object' || !('error' in outcome)) return undefined;
  const { error } = outcome as { error?: unknown };
  if (error === null || error === undefined) return undefined;
  if (typeof error === 'object' && 'message' in error) {
    const { message } = error as { message?: unknown };
    if (typeof message === 'string' && message.length > 0) return message;
  }
  return '';
}

/**
 * Runs a Better Auth call and always comes back with something to show.
 *
 * The client returns `{ error }` for a request the server rejected, but it
 * *throws* when the request never arrives at all: a dropped connection, or
 * the API being down. Without this, that case left a button spinning forever
 * with nothing on screen explaining why, which is the worst possible
 * behaviour in a product people use to get paid.
 *
 * `T` is deliberately unconstrained. Describing the expected shape in the
 * signature made TypeScript unify it against Better Auth's very large generic
 * return types, and the type checker ran out of memory.
 */
export async function attemptAuth<T>(
  call: () => Promise<T>,
  fallback: string,
): Promise<{ outcome: T | null; error?: string }> {
  try {
    const outcome = await call();
    const failed = failureMessage(outcome);
    if (failed !== undefined) {
      return { outcome: null, error: failed.length > 0 ? failed : fallback };
    }
    return { outcome };
  } catch {
    return {
      outcome: null,
      error: 'We could not reach Paysora. Check your connection and try again.',
    };
  }
}
