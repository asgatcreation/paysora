import { Global, Module } from '@nestjs/common';

import { authProvider } from './auth.provider.js';
import { PermissionsGuard } from './permissions.guard.js';
import { SessionGuard } from './session.guard.js';

@Global()
@Module({
  providers: [authProvider, SessionGuard, PermissionsGuard],
  exports: [authProvider, SessionGuard, PermissionsGuard],
})
export class AuthModule {}
