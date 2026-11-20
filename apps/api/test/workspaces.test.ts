import { ROLES, type Role } from '@paysora/shared';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  cleanUp,
  json,
  startHarness,
  type BusinessRow,
  type BusinessSummary,
  type CurrentBusinessResponse,
  type ErrorResponse,
  type Harness,
  type InvitationRow,
  type MembersResponse,
  type MembershipRow,
  type TestActor,
} from './harness.js';

/**
 * Workspace creation, switching, the profile and the invitation flow, over
 * HTTP against a real database.
 */

let h: Harness;
const userIds: string[] = [];
const businessIds: string[] = [];

/** Signs someone in and remembers them for clean-up. */
async function person(name: string): Promise<TestActor> {
  const actor = await h.signIn(name);
  userIds.push(actor.userId);
  return actor;
}

function api() {
  return request(h.server);
}

/** Creates a workspace for someone and registers it for clean-up. */
async function createWorkspace(
  actor: TestActor,
  body: Record<string, unknown>,
): Promise<BusinessRow> {
  const response = await api().post('/api/businesses').set(actor.headers).send(body).expect(201);
  const business = json<BusinessRow>(response);
  businessIds.push(business.id);
  return business;
}

beforeAll(async () => {
  h = await startHarness();
});

afterAll(async () => {
  // startHarness may have refused to run, leaving h unset; without this the
  // cleanup throws over the top of the real reason.
  if (!h) return;
  await cleanUp(h.prisma, { userIds, businessIds });
  await h.close();
});

describe('health', () => {
  it('answers without a session', async () => {
    await api().get('/health').expect(200);
  });
});

describe('authentication', () => {
  it('refuses every workspace endpoint without a session', async () => {
    await api().get('/api/businesses').expect(401);
    await api().post('/api/businesses').send({ name: 'No Session Ltd' }).expect(401);
    await api().get('/api/businesses/current').expect(401);
  });

  it('refuses an unknown session token', async () => {
    await api().get('/api/businesses').set('x-test-session', 'not-a-real-token').expect(401);
  });
});

describe('creating a workspace', () => {
  it('makes the creator its owner, with defaults and an onboarding checklist', async () => {
    const owner = await person('Ada Owner');
    const created = await createWorkspace(owner, { name: 'Ada Studios', type: 'FREELANCER' });

    expect(created).toMatchObject({
      name: 'Ada Studios',
      slug: 'ada-studios',
      type: 'FREELANCER',
      defaultCurrency: 'NGN',
      // The Nigerian defaults: 7.5% VAT in basis points, 14-day terms.
      vatRateBp: 750,
      defaultPaymentTermsDays: 14,
    });
    expect(created.invoiceNumberFormat).toContain('INV');

    const list = json<BusinessSummary[]>(
      await api().get('/api/businesses').set(owner.headers).expect(200),
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: created.id, role: 'OWNER' });

    await h.setActive(owner, created.id);
    const profile = json<BusinessRow>(
      await api().get('/api/businesses/current/profile').set(owner.headers).expect(200),
    );
    expect(profile.onboardingSteps?.map((step) => step.step).sort()).toEqual([
      'CONNECT_PROVIDER',
      'FIRST_CLIENT',
      'FIRST_INVOICE',
      'PROFILE',
    ]);
  });

  it('gives a second workspace of the same name a different slug', async () => {
    const owner = await person('Slug Clash');
    const first = await createWorkspace(owner, { name: 'Same Name Ltd' });
    const second = await createWorkspace(owner, { name: 'Same Name Ltd' });

    expect(second.slug).not.toBe(first.slug);
    expect(second.slug.startsWith('same-name-ltd')).toBe(true);
  });

  it('rejects a bad body with the offending field named', async () => {
    const owner = await person('Bad Body');
    const response = await api()
      .post('/api/businesses')
      .set(owner.headers)
      .send({ name: 'x', type: 'SOMETHING_ELSE' })
      .expect(400);

    const reported = JSON.stringify(json<unknown>(response));
    expect(reported).toContain('name');
    expect(reported).toContain('type');
  });
});

describe('switching workspace', () => {
  it('activates a workspace the user belongs to and reports it as current', async () => {
    const owner = await person('Switcher');
    const created = await createWorkspace(owner, { name: 'Switch Co' });

    const before = json<CurrentBusinessResponse>(
      await api().get('/api/businesses/current').set(owner.headers).expect(200),
    );
    expect(before).toEqual({ business: null });

    await api().post(`/api/businesses/${created.id}/activate`).set(owner.headers).expect(200);

    const after = json<CurrentBusinessResponse>(
      await api().get('/api/businesses/current').set(owner.headers).expect(200),
    );
    expect(after.business).toMatchObject({ id: created.id, role: 'OWNER' });
  });

  it('refuses to activate a workspace belonging to someone else', async () => {
    const owner = await person('Tenant One');
    const outsider = await person('Tenant Two');
    const created = await createWorkspace(owner, { name: 'Private Books' });

    const denied = json<ErrorResponse>(
      await api().post(`/api/businesses/${created.id}/activate`).set(outsider.headers).expect(403),
    );

    // The message must not reveal whether that workspace exists.
    expect(denied.message).toBe('You do not have access to that business.');
  });

  it('drops the active workspace from a session whose membership is revoked', async () => {
    const owner = await person('Still Here');
    const removed = await person('Gone Tomorrow');
    const created = await createWorkspace(owner, { name: 'Revocation Ltd' });

    const membershipId = await h.addMember(created.id, removed, 'STAFF');
    await h.setActive(removed, created.id);
    const whileMember = json<CurrentBusinessResponse>(
      await api().get('/api/businesses/current').set(removed.headers).expect(200),
    );
    expect(whileMember.business).toMatchObject({ id: created.id, role: 'STAFF' });

    // Suspension alone is enough: the session row still points at the
    // workspace, so only the per-request membership check can catch this.
    await h.prisma.client.membership.update({
      where: { id: membershipId },
      data: { status: 'SUSPENDED' },
    });

    const afterSuspension = json<CurrentBusinessResponse>(
      await api().get('/api/businesses/current').set(removed.headers).expect(200),
    );
    expect(afterSuspension).toEqual({ business: null });
  });

  it('hides a soft-deleted workspace from the switcher and from the session', async () => {
    const owner = await person('Soft Delete');
    const created = await createWorkspace(owner, { name: 'Closed Shop' });
    await h.setActive(owner, created.id);

    await h.prisma.client.business.update({
      where: { id: created.id },
      data: { deletedAt: new Date() },
    });

    const list = json<BusinessSummary[]>(
      await api().get('/api/businesses').set(owner.headers).expect(200),
    );
    expect(list).toHaveLength(0);

    const current = json<CurrentBusinessResponse>(
      await api().get('/api/businesses/current').set(owner.headers).expect(200),
    );
    expect(current).toEqual({ business: null });
  });
});

describe('the business profile', () => {
  it('saves changes and records only the changed fields in the audit trail', async () => {
    const owner = await person('Profile Editor');
    const created = await createWorkspace(owner, { name: 'Audit Trail Ltd' });
    await h.setActive(owner, created.id);

    const updated = json<BusinessRow>(
      await api()
        .patch('/api/businesses/current/profile')
        .set(owner.headers)
        .send({ tin: '12345678-0001', phone: '+2348100000000', vatRegistered: true })
        .expect(200),
    );
    expect(updated).toMatchObject({
      tin: '12345678-0001',
      phone: '+2348100000000',
      vatRegistered: true,
    });

    const entries = await h.prisma.client.auditLog.findMany({
      where: { businessId: created.id, action: 'business.updated' },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.actorUserId).toBe(owner.userId);
    // Previous values recorded, and nothing the request did not touch.
    expect(entries[0]?.before).toEqual({ tin: null, phone: null, vatRegistered: false });
    expect(entries[0]?.after).toEqual({
      tin: '12345678-0001',
      phone: '+2348100000000',
      vatRegistered: true,
    });
    expect(Object.keys(entries[0]?.after as object)).not.toContain('name');
  });

  it('rejects an invalid brand colour and an out-of-range VAT rate', async () => {
    const owner = await person('Validator');
    const created = await createWorkspace(owner, { name: 'Validation Ltd' });
    await h.setActive(owner, created.id);

    await api()
      .patch('/api/businesses/current/profile')
      .set(owner.headers)
      .send({ brandColor: 'teal' })
      .expect(400);

    await api()
      .patch('/api/businesses/current/profile')
      .set(owner.headers)
      .send({ vatRateBp: 20_000 })
      .expect(400);

    const unchanged = await h.prisma.client.business.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(unchanged.brandColor).not.toBe('teal');
    expect(unchanged.vatRateBp).toBe(750);
  });

  it('asks for a workspace to be selected first, rather than guessing one', async () => {
    const owner = await person('No Active Workspace');
    await createWorkspace(owner, { name: 'Unselected Ltd' });

    const response = json<ErrorResponse>(
      await api().get('/api/businesses/current/profile').set(owner.headers).expect(400),
    );
    expect(response.message).toContain('No active workspace');
  });
});

describe('invitations', () => {
  it('emails a one-time token and never returns it over the API', async () => {
    const owner = await person('Inviter');
    const created = await createWorkspace(owner, { name: 'Invite Co' });
    await h.setActive(owner, created.id);

    h.mail.sent.length = 0;
    const response = await api()
      .post('/api/businesses/current/members')
      .set(owner.headers)
      .send({ email: 'Accountant@Example.com', role: 'ACCOUNTANT' })
      .expect(201);
    const invited = json<InvitationRow>(response);

    // Normalised by the shared schema before it reaches the database.
    expect(invited).toMatchObject({ email: 'accountant@example.com', role: 'ACCOUNTANT' });
    expect(JSON.stringify(invited)).not.toContain('token');

    expect(h.mail.sent).toHaveLength(1);
    const sent = h.mail.sent[0]!;
    expect(sent.to).toBe('accountant@example.com');
    const token = /token=([A-Za-z0-9_-]+)/.exec(sent.text)?.[1];
    expect(token).toBeTruthy();

    // Only the hash is stored, so a database leak cannot be replayed.
    const row = await h.prisma.client.invitation.findUniqueOrThrow({ where: { id: invited.id } });
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toHaveLength(64);
    expect(row.tokenHash).toBe(
      createHash('sha256')
        .update(token ?? '')
        .digest('hex'),
    );

    const members = json<MembersResponse>(
      await api().get('/api/businesses/current/members').set(owner.headers).expect(200),
    );
    expect(members.members).toHaveLength(1);
    expect(members.invitations).toHaveLength(1);
  });

  it('refuses to invite anyone as OWNER', async () => {
    const owner = await person('Owner Guard');
    const created = await createWorkspace(owner, { name: 'Owner Guard Ltd' });
    await h.setActive(owner, created.id);

    await api()
      .post('/api/businesses/current/members')
      .set(owner.headers)
      .send({ email: 'someone@example.com', role: 'OWNER' })
      .expect(400);
  });

  it('refuses to invite an existing member twice', async () => {
    const owner = await person('Duplicate Guard');
    const member = await person('Already In');
    const created = await createWorkspace(owner, { name: 'Duplicate Ltd' });
    await h.setActive(owner, created.id);
    await h.addMember(created.id, member, 'STAFF');

    const response = json<ErrorResponse>(
      await api()
        .post('/api/businesses/current/members')
        .set(owner.headers)
        .send({ email: member.email, role: 'STAFF' })
        .expect(400),
    );
    expect(response.message).toContain('already a member');
  });

  it('re-inviting the same address replaces the token rather than duplicating', async () => {
    const owner = await person('Re-inviter');
    const created = await createWorkspace(owner, { name: 'Reinvite Ltd' });
    await h.setActive(owner, created.id);

    const first = json<InvitationRow>(
      await api()
        .post('/api/businesses/current/members')
        .set(owner.headers)
        .send({ email: 'again@example.com', role: 'STAFF' })
        .expect(201),
    );
    const firstHash = (
      await h.prisma.client.invitation.findUniqueOrThrow({ where: { id: first.id } })
    ).tokenHash;

    const second = json<InvitationRow>(
      await api()
        .post('/api/businesses/current/members')
        .set(owner.headers)
        .send({ email: 'again@example.com', role: 'ACCOUNTANT' })
        .expect(201),
    );

    expect(second.id).toBe(first.id);
    const updated = await h.prisma.client.invitation.findUniqueOrThrow({ where: { id: first.id } });
    expect(updated.role).toBe('ACCOUNTANT');
    expect(updated.tokenHash).not.toBe(firstHash);

    const all = await h.prisma.client.invitation.findMany({
      where: { businessId: created.id, email: 'again@example.com' },
    });
    expect(all).toHaveLength(1);
  });
});

describe('members', () => {
  it('changes a role and audits it', async () => {
    const owner = await person('Role Changer');
    const member = await person('Promoted');
    const created = await createWorkspace(owner, { name: 'Promotion Ltd' });
    await h.setActive(owner, created.id);
    const membershipId = await h.addMember(created.id, member, 'VIEWER');

    const changed = json<MembershipRow>(
      await api()
        .patch(`/api/businesses/current/members/${membershipId}`)
        .set(owner.headers)
        .send({ role: 'ACCOUNTANT' })
        .expect(200),
    );
    expect(changed.role).toBe('ACCOUNTANT');

    const audit = await h.prisma.client.auditLog.findFirstOrThrow({
      where: { businessId: created.id, action: 'member.role_changed' },
    });
    expect(audit.before).toEqual({ role: 'VIEWER' });
    expect(audit.after).toEqual({ role: 'ACCOUNTANT' });
  });

  it('removes a member and clears the workspace from their session', async () => {
    const owner = await person('Remover');
    const member = await person('Removed');
    const created = await createWorkspace(owner, { name: 'Removal Ltd' });
    await h.setActive(owner, created.id);
    const membershipId = await h.addMember(created.id, member, 'STAFF');
    await h.setActive(member, created.id);

    await api()
      .delete(`/api/businesses/current/members/${membershipId}`)
      .set(owner.headers)
      .expect(204);

    const session = await h.prisma.client.session.findUniqueOrThrow({
      where: { id: member.sessionId },
    });
    expect(session.activeBusinessId).toBeNull();

    const theirList = json<BusinessSummary[]>(
      await api().get('/api/businesses').set(member.headers).expect(200),
    );
    expect(theirList).toHaveLength(0);
  });

  it('will not let a workspace lose its last owner', async () => {
    const owner = await person('Lonely Owner');
    const created = await createWorkspace(owner, { name: 'Last Owner Ltd' });
    await h.setActive(owner, created.id);

    const ownMembership = await h.prisma.client.membership.findFirstOrThrow({
      where: { businessId: created.id, userId: owner.userId },
    });

    const demotion = json<ErrorResponse>(
      await api()
        .patch(`/api/businesses/current/members/${ownMembership.id}`)
        .set(owner.headers)
        .send({ role: 'STAFF' })
        .expect(400),
    );
    expect(demotion.message).toContain('at least one owner');

    await api()
      .delete(`/api/businesses/current/members/${ownMembership.id}`)
      .set(owner.headers)
      .expect(400);

    // Still an owner afterwards: the failed attempts left nothing behind.
    const unchanged = await h.prisma.client.membership.findFirstOrThrow({
      where: { id: ownMembership.id },
    });
    expect(unchanged.role).toBe('OWNER');
  });

  it('allows the last owner to step down once someone else is an owner', async () => {
    const owner = await person('Handing Over');
    const successor = await person('Taking Over');
    const created = await createWorkspace(owner, { name: 'Succession Ltd' });
    await h.setActive(owner, created.id);
    const successorMembership = await h.addMember(created.id, successor, 'ADMIN');

    await api()
      .patch(`/api/businesses/current/members/${successorMembership}`)
      .set(owner.headers)
      .send({ role: 'OWNER' })
      .expect(200);

    const ownMembership = await h.prisma.client.membership.findFirstOrThrow({
      where: { businessId: created.id, userId: owner.userId },
    });
    await api()
      .patch(`/api/businesses/current/members/${ownMembership.id}`)
      .set(owner.headers)
      .send({ role: 'ACCOUNTANT' })
      .expect(200);
  });

  it('will not touch a membership belonging to another workspace', async () => {
    const owner = await person('Boundary One');
    const other = await person('Boundary Two');
    const mine = await createWorkspace(owner, { name: 'Mine Ltd' });
    const theirs = await createWorkspace(other, { name: 'Theirs Ltd' });
    await h.setActive(owner, mine.id);

    const theirMembership = await h.prisma.client.membership.findFirstOrThrow({
      where: { businessId: theirs.id },
    });

    // A valid membership id, but not one in the caller's workspace.
    await api()
      .patch(`/api/businesses/current/members/${theirMembership.id}`)
      .set(owner.headers)
      .send({ role: 'VIEWER' })
      .expect(404);

    const untouched = await h.prisma.client.membership.findUniqueOrThrow({
      where: { id: theirMembership.id },
    });
    expect(untouched.role).toBe('OWNER');
  });
});

describe('the role list', () => {
  it('covers every role the application defines', () => {
    // A guard against adding a role and forgetting the permission tests.
    const expected: Role[] = ['ACCOUNTANT', 'ADMIN', 'OWNER', 'STAFF', 'VIEWER'];
    expect([...ROLES].sort()).toEqual(expected.sort());
  });
});
