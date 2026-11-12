import type { Role } from '@paysora/shared';

/**
 * Injection token for the Better Auth instance.
 *
 * The instance's *type* lives in auth.provider.ts as `Auth`, inferred from the
 * actual configuration. Better Auth's return type is generic over the options
 * it was given, so a hand-written annotation widens it to the defaults and
 * stops being assignable.
 */
export const AUTH = Symbol('PAYSORA_AUTH');

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
}

/**
 * What the guards attach to the request. `business` is present only when the
 * session has an active workspace that the user is really a member of —
 * membership is re-checked on every request rather than trusted from the
 * session row.
 */
export interface RequestContext {
  user: AuthenticatedUser;
  sessionId: string;
  business?: {
    id: string;
    slug: string;
    name: string;
    role: Role;
  };
}
