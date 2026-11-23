import { Module } from '@nestjs/common';

import { LedgerController } from './ledger.controller.js';
import { LedgerService } from './ledger.service.js';

// PrismaModule is @Global, so it needs no import here.
@Module({
  controllers: [LedgerController],
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule {}
