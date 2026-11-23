import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Membership, Prisma, Role } from '@paysora/db';
import type { CreateBusinessInput, InviteMemberInput, UpdateBusinessInput } from '@paysora/shared';
import { randomBytes, createHash } from 'node:crypto';

import { AuditService } from '../audit/audit.service.js';
import { seedChartOfAccounts } from '../ledger/chart-of-accounts.js';
import { PrismaService } from '../prisma/prisma.service.js';

const INVITATION_LIFETIME_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'business'
  );
}

@Injectable()
export class BusinessesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Every workspace this user belongs to, for the switcher. */
  async listForUser(userId: string) {
    const memberships = await this.prisma.client.membership.findMany({
      where: { userId, status: 'ACTIVE', business: { deletedAt: null } },
      include: {
        business: {
          select: { id: true, name: true, slug: true, type: true, logoKey: true, brandColor: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return memberships.map((membership) => ({
      ...membership.business,
      role: membership.role,
    }));
  }

  /**
   * Creates a workspace and makes the creator its OWNER, in one transaction
   * along with the chart of accounts, the onboarding checklist and the audit
   * record. A business with no owner, no audit trail, or no ledger to post
   * into must not be possible.
   */
  async create(userId: string, input: CreateBusinessInput) {
    return this.prisma.client.$transaction(async (tx) => {
      const base = slugify(input.name);
      let slug = base;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const taken = await tx.business.findUnique({ where: { slug }, select: { id: true } });
        if (!taken) break;
        slug = `${base}-${randomBytes(3).toString('hex')}`;
      }

      const business = await tx.business.create({
        data: {
          name: input.name,
          slug,
          type: input.type,
          defaultCurrency: input.defaultCurrency,
          memberships: { create: { userId, role: 'OWNER' } },
          onboardingSteps: {
            create: [
              { step: 'PROFILE' },
              { step: 'CONNECT_PROVIDER' },
              { step: 'FIRST_CLIENT' },
              { step: 'FIRST_INVOICE' },
            ],
          },
        },
      });

      // Inside the same transaction: a workspace whose books do not exist
      // yet is a workspace the first invoice cannot post against.
      await seedChartOfAccounts(tx, business.id);

      await this.audit.record(
        {
          businessId: business.id,
          actorUserId: userId,
          action: 'business.created',
          entityType: 'Business',
          entityId: business.id,
          after: { name: business.name, slug: business.slug, type: business.type },
        },
        tx,
      );

      return business;
    });
  }

  async findBySlugOrId(businessId: string) {
    const business = await this.prisma.client.business.findFirst({
      where: { id: businessId, deletedAt: null },
      include: { onboardingSteps: { orderBy: { step: 'asc' } } },
    });
    if (!business) throw new NotFoundException('Business not found.');
    return business;
  }

  async update(businessId: string, userId: string, input: UpdateBusinessInput) {
    const existing = await this.findBySlugOrId(businessId);

    // The audit entry records only the fields this request actually changed,
    // with their previous values, rather than a whole-row snapshot. That keeps
    // the trail readable and avoids copying unrelated data on every edit.
    const changedKeys = Object.keys(input) as (keyof UpdateBusinessInput)[];
    const before: Record<string, Prisma.InputJsonValue> = {};
    const after: Record<string, Prisma.InputJsonValue> = {};
    for (const key of changedKeys) {
      before[key] = (existing[key as keyof typeof existing] ?? null) as Prisma.InputJsonValue;
      after[key] = (input[key] ?? null) as Prisma.InputJsonValue;
    }

    return this.prisma.client.$transaction(async (tx) => {
      const updated = await tx.business.update({ where: { id: businessId }, data: input });
      await this.audit.record(
        {
          businessId,
          actorUserId: userId,
          action: 'business.updated',
          entityType: 'Business',
          entityId: businessId,
          before,
          after,
        },
        tx,
      );
      return updated;
    });
  }

  /** Switch the active workspace, after proving membership. */
  async setActiveBusiness(sessionId: string, userId: string, businessId: string) {
    const membership = await this.prisma.client.membership.findUnique({
      where: { userId_businessId: { userId, businessId } },
      include: { business: { select: { id: true, name: true, slug: true, deletedAt: true } } },
    });

    if (!membership || membership.status !== 'ACTIVE' || membership.business.deletedAt !== null) {
      // Deliberately the same message either way: whether a business exists
      // is not something a non-member should be able to probe.
      throw new ForbiddenException('You do not have access to that business.');
    }

    await this.prisma.client.session.update({
      where: { id: sessionId },
      data: { activeBusinessId: businessId },
    });

    return {
      id: membership.business.id,
      name: membership.business.name,
      slug: membership.business.slug,
      role: membership.role,
    };
  }

  async listMembers(businessId: string) {
    const members = await this.prisma.client.membership.findMany({
      where: { businessId },
      include: { user: { select: { id: true, name: true, email: true, image: true } } },
      orderBy: { createdAt: 'asc' },
    });

    const invitations = await this.prisma.client.invitation.findMany({
      where: { businessId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });

    return { members, invitations };
  }

  /**
   * Invites someone. Returns the raw token so the caller can email it; only
   * its hash is stored, so a database leak cannot be used to join a workspace.
   */
  async invite(businessId: string, invitedById: string, input: InviteMemberInput) {
    const existing = await this.prisma.client.membership.findFirst({
      where: { businessId, user: { email: input.email } },
      select: { id: true },
    });
    if (existing) throw new BadRequestException('That person is already a member.');

    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');

    const invitation = await this.prisma.client.$transaction(async (tx) => {
      const created = await tx.invitation.upsert({
        where: { businessId_email: { businessId, email: input.email } },
        create: {
          businessId,
          email: input.email,
          role: input.role,
          tokenHash,
          invitedById,
          expiresAt: new Date(Date.now() + INVITATION_LIFETIME_MS),
        },
        update: {
          role: input.role,
          tokenHash,
          invitedById,
          expiresAt: new Date(Date.now() + INVITATION_LIFETIME_MS),
          revokedAt: null,
          acceptedAt: null,
        },
      });

      await this.audit.record(
        {
          businessId,
          actorUserId: invitedById,
          action: 'member.invited',
          entityType: 'Invitation',
          entityId: created.id,
          after: { email: input.email, role: input.role },
        },
        tx,
      );

      return created;
    });

    return { invitation, token };
  }

  async changeMemberRole(
    businessId: string,
    actorUserId: string,
    membershipId: string,
    role: Role,
  ): Promise<Membership> {
    return this.prisma.client.$transaction(async (tx) => {
      const membership = await tx.membership.findFirst({ where: { id: membershipId, businessId } });
      if (!membership) throw new NotFoundException('That member was not found.');

      if (membership.role === 'OWNER' && role !== 'OWNER') {
        await this.assertNotLastOwner(tx, businessId, membershipId);
      }

      const updated = await tx.membership.update({ where: { id: membershipId }, data: { role } });

      await this.audit.record(
        {
          businessId,
          actorUserId,
          action: 'member.role_changed',
          entityType: 'Membership',
          entityId: membershipId,
          before: { role: membership.role },
          after: { role },
        },
        tx,
      );

      return updated;
    });
  }

  async removeMember(businessId: string, actorUserId: string, membershipId: string): Promise<void> {
    await this.prisma.client.$transaction(async (tx) => {
      const membership = await tx.membership.findFirst({ where: { id: membershipId, businessId } });
      if (!membership) throw new NotFoundException('That member was not found.');

      if (membership.role === 'OWNER') {
        await this.assertNotLastOwner(tx, businessId, membershipId);
      }

      await tx.membership.delete({ where: { id: membershipId } });

      // Anyone whose session was pointed at this workspace loses it at once.
      await tx.session.updateMany({
        where: { userId: membership.userId, activeBusinessId: businessId },
        data: { activeBusinessId: null },
      });

      await this.audit.record(
        {
          businessId,
          actorUserId,
          action: 'member.removed',
          entityType: 'Membership',
          entityId: membershipId,
          before: { userId: membership.userId, role: membership.role },
        },
        tx,
      );
    });
  }

  /**
   * A business must always keep at least one owner. Without this, an owner
   * could demote or remove themselves and lock everyone out of the payment
   * keys and refunds permanently.
   */
  private async assertNotLastOwner(
    tx: Prisma.TransactionClient,
    businessId: string,
    excludingMembershipId: string,
  ): Promise<void> {
    const remainingOwners = await tx.membership.count({
      where: {
        businessId,
        role: 'OWNER',
        status: 'ACTIVE',
        id: { not: excludingMembershipId },
      },
    });
    if (remainingOwners === 0) {
      throw new BadRequestException(
        'A business must have at least one owner. Promote someone else to owner first.',
      );
    }
  }
}
