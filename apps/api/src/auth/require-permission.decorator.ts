import { SetMetadata } from '@nestjs/common';
import type { Permission } from '@paysora/shared';

export const REQUIRED_PERMISSIONS = 'paysora:requiredPermissions';

/**
 * Declares which permissions a route needs, checked against the caller's role
 * in their active workspace.
 *
 *   @RequirePermission('refund:issue')
 *   @Post(':id/refund')
 */
export const RequirePermission = (...permissions: Permission[]): MethodDecorator & ClassDecorator =>
  SetMetadata(REQUIRED_PERMISSIONS, permissions);
