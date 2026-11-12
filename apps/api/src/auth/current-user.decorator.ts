import { BadRequestException, createParamDecorator, type ExecutionContext } from '@nestjs/common';

import type { AuthenticatedUser, RequestContext } from './auth.types.js';
import type { RequestWithContext } from './session.guard.js';

function contextOf(ctx: ExecutionContext): RequestContext {
  const request = ctx.switchToHttp().getRequest<RequestWithContext>();
  if (!request.context) {
    throw new BadRequestException('No authenticated context on this request.');
  }
  return request.context;
}

/** The signed-in user. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => contextOf(ctx).user,
);

/**
 * The active workspace, with the caller's role in it. Throws when there is
 * none, so a handler can rely on it being present.
 */
export const CurrentBusiness = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): NonNullable<RequestContext['business']> => {
    const { business } = contextOf(ctx);
    if (!business) {
      throw new BadRequestException(
        'No active workspace. Select a business before calling this endpoint.',
      );
    }
    return business;
  },
);

/** The whole context, for handlers that work with or without a workspace. */
export const Ctx = createParamDecorator((_data: unknown, ctx: ExecutionContext): RequestContext =>
  contextOf(ctx),
);
