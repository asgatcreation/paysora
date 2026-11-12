import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type Permission, can } from '@paysora/shared';

import { REQUIRED_PERMISSIONS } from './require-permission.decorator.js';
import type { RequestWithContext } from './session.guard.js';

/**
 * Enforces the shared permission matrix.
 *
 * The matrix itself lives in @paysora/shared so the web app can grey out
 * controls using exactly the same rules, but this guard is the only thing that
 * actually enforces them. The UI is a convenience; this is the gate.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission[]>(REQUIRED_PERMISSIONS, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<RequestWithContext>();
    const ctx = request.context;

    if (!ctx) {
      // Means SessionGuard did not run before this one, which is a wiring bug.
      throw new ForbiddenException('No authenticated context on this request.');
    }

    if (!ctx.business) {
      throw new BadRequestException(
        'No active workspace. Select a business before calling this endpoint.',
      );
    }

    const missing = required.filter((permission) => !can(ctx.business!.role, permission));
    if (missing.length > 0) {
      throw new ForbiddenException(
        `Your role (${ctx.business.role}) cannot do this. Missing: ${missing.join(', ')}.`,
      );
    }

    return true;
  }
}
