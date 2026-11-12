import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { PrismaService } from '../prisma/prisma.service.js';
import { IS_PUBLIC } from './public.decorator.js';
import { AUTH, type RequestContext } from './auth.types.js';
import type { Auth } from './auth.provider.js';

/** Express request with the context the guards attach. */
export interface RequestWithContext extends Request {
  context?: RequestContext;
}

/** Node's header bag into the web-standard Headers that Better Auth expects. */
function toHeaders(request: Request): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else if (value !== undefined) {
      headers.set(key, value);
    }
  }
  return headers;
}

/**
 * Resolves the signed-in user, and the workspace they are currently looking
 * at, onto the request.
 *
 * The active workspace is read from the session row but **membership is
 * re-checked against the database on every request**. A stale or tampered
 * session must never grant access to a business the user was removed from.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<RequestWithContext>();

    const session = await this.auth.api.getSession({ headers: toHeaders(request) });
    if (!session?.user) {
      throw new UnauthorizedException('You are not signed in.');
    }

    const requestContext: RequestContext = {
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
        emailVerified: session.user.emailVerified,
        twoFactorEnabled: Boolean(
          (session.user as { twoFactorEnabled?: boolean }).twoFactorEnabled,
        ),
      },
      sessionId: session.session.id,
    };

    // The active workspace is read from our own session row, not from what
    // Better Auth returns: activeBusinessId is a Paysora column that the
    // library does not know about, so it is absent from its session object
    // (and its cookie cache could serve a stale value anyway).
    const sessionRow = await this.prisma.client.session.findUnique({
      where: { id: session.session.id },
      select: { activeBusinessId: true },
    });
    const activeBusinessId = sessionRow?.activeBusinessId;

    if (activeBusinessId) {
      const membership = await this.prisma.client.membership.findUnique({
        where: { userId_businessId: { userId: session.user.id, businessId: activeBusinessId } },
        include: { business: { select: { id: true, slug: true, name: true, deletedAt: true } } },
      });

      // Suspended membership, deleted business or revoked access: the session
      // simply has no active workspace, rather than erroring. The client then
      // prompts the user to pick one.
      if (membership && membership.status === 'ACTIVE' && membership.business.deletedAt === null) {
        requestContext.business = {
          id: membership.business.id,
          slug: membership.business.slug,
          name: membership.business.name,
          role: membership.role,
        };
      }
    }

    request.context = requestContext;
    return true;
  }
}
