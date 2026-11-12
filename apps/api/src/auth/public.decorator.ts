import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'paysora:isPublic';

/**
 * Marks a route as reachable without a session.
 *
 * Authentication is on by default for every route: a new endpoint is private
 * unless someone deliberately opts out, which is the safe direction for a
 * product holding other businesses' financial data.
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);
