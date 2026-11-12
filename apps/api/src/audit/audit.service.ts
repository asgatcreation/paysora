import { Injectable } from '@nestjs/common';
import type { ActorType, Prisma } from '@paysora/db';

import { PrismaService } from '../prisma/prisma.service.js';

export interface AuditInput {
  businessId?: string | null;
  actorUserId?: string | null;
  actorType?: ActorType;
  action: string;
  entityType?: string;
  entityId?: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

/**
 * The audit trail.
 *
 * Present from the first milestone so that nothing built later can forget it.
 * Writes are made inside the caller's transaction where one exists, so an
 * audit record and the change it describes land together or not at all — an
 * audit log that can disagree with the data is worse than none.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput, tx?: Prisma.TransactionClient): Promise<void> {
    const client = tx ?? this.prisma.client;
    await client.auditLog.create({
      data: {
        businessId: input.businessId ?? null,
        actorUserId: input.actorUserId ?? null,
        actorType: input.actorType ?? 'USER',
        action: input.action,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        before: input.before ?? undefined,
        after: input.after ?? undefined,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        requestId: input.requestId ?? null,
      },
    });
  }
}
