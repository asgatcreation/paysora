import { PERMISSIONS, ROLES, can, type Permission, type Role } from '@paysora/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  cleanUp,
  json,
  startHarness,
  type BusinessRow,
  type ErrorResponse,
  type Harness,
  type TestActor,
} from './harness.js';

/**
 * The permission matrix, enforced over HTTP.
 *
 * `packages/shared` already tests the matrix as a data structure. What this
 * file proves is the part that actually protects money: that the *routes*
 * honour it. Every guarded endpoint is called once by every role, and both the
 * allow and the deny are asserted — a guard that lets everyone through would
 * pass a test that only ever checks the happy path.
 */

interface Fixture {
  businessId: string;
  /** A membership in this workspace that a test may safely modify. */
  spareMembershipId: string;
}

interface GuardedRoute {
  name: string;
  permission: Permission;
  /** Makes the request as the given person; resolves to the HTTP status. */
  call: (actor: TestActor, fixture: Fixture) => Promise<number>;
  /** The status a permitted role should get. */
  allowed: number;
}

let h: Harness;
const userIds: string[] = [];
const businessIds: string[] = [];

function api() {
  return request(h.server);
}

async function person(name: string): Promise<TestActor> {
  const actor = await h.signIn(name);
  userIds.push(actor.userId);
  return actor;
}

/**
 * A fresh workspace with the given person holding exactly the given role and
 * their session pointed at it, plus a spare member to act upon.
 */
async function workspaceFor(role: Role): Promise<{ actor: TestActor; fixture: Fixture }> {
  // Created by a separate owner, so the role under test is exactly `role` —
  // including when it is not OWNER.
  const creator = await person(`Creator for ${role}`);
  const created = json<BusinessRow>(
    await api()
      .post('/api/businesses')
      .set(creator.headers)
      .send({ name: `Matrix ${role} ${String(Date.now())}` })
      .expect(201),
  );
  businessIds.push(created.id);

  const actor = await person(`A ${role}`);
  // For OWNER this makes a second owner, so the last-owner rule can never be
  // what a route refuses on.
  await h.addMember(created.id, actor, role);
  await h.setActive(actor, created.id);

  const spare = await person(`Spare for ${role}`);
  const spareMembershipId = await h.addMember(created.id, spare, 'VIEWER');

  return { actor, fixture: { businessId: created.id, spareMembershipId } };
}

const routes: GuardedRoute[] = [
  {
    name: 'GET /businesses/current/profile',
    permission: 'invoice:view',
    allowed: 200,
    call: async (actor) =>
      (await api().get('/api/businesses/current/profile').set(actor.headers)).status,
  },
  {
    name: 'GET /businesses/current/members',
    permission: 'invoice:view',
    allowed: 200,
    call: async (actor) =>
      (await api().get('/api/businesses/current/members').set(actor.headers)).status,
  },
  {
    name: 'PATCH /businesses/current/profile',
    permission: 'settings:manage',
    allowed: 200,
    call: async (actor) =>
      (
        await api()
          .patch('/api/businesses/current/profile')
          .set(actor.headers)
          .send({ invoiceNotes: 'Thank you for your business.' })
      ).status,
  },
  {
    name: 'POST /businesses/current/members',
    permission: 'team:manage',
    allowed: 201,
    call: async (actor) =>
      (
        await api()
          .post('/api/businesses/current/members')
          .set(actor.headers)
          .send({ email: `invitee-${actor.userId}@example.com`, role: 'STAFF' })
      ).status,
  },
  {
    name: 'PATCH /businesses/current/members/:id',
    permission: 'team:manage',
    allowed: 200,
    call: async (actor, fixture) =>
      (
        await api()
          .patch(`/api/businesses/current/members/${fixture.spareMembershipId}`)
          .set(actor.headers)
          .send({ role: 'STAFF' })
      ).status,
  },
  {
    name: 'DELETE /businesses/current/members/:id',
    permission: 'team:manage',
    allowed: 204,
    call: async (actor, fixture) =>
      (
        await api()
          .delete(`/api/businesses/current/members/${fixture.spareMembershipId}`)
          .set(actor.headers)
      ).status,
  },
];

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

describe('every guarded route against every role', () => {
  for (const route of routes) {
    for (const role of ROLES) {
      const permitted = can(role, route.permission);
      it(`${permitted ? 'allows' : 'denies'} ${role}: ${route.name}`, async () => {
        const { actor, fixture } = await workspaceFor(role);
        const status = await route.call(actor, fixture);

        if (permitted) {
          expect(status).toBe(route.allowed);
        } else {
          // 403, not 404 and not a quiet success: the caller is told that
          // their role is the problem.
          expect(status).toBe(403);
        }
      });
    }
  }
});

describe('a denial explains itself without leaking', () => {
  it('names the role and the missing permission', async () => {
    const { actor } = await workspaceFor('STAFF');
    const denied = json<ErrorResponse>(
      await api()
        .patch('/api/businesses/current/profile')
        .set(actor.headers)
        .send({ tin: 'should-not-be-saved' })
        .expect(403),
    );

    expect(denied.message).toContain('STAFF');
    expect(denied.message).toContain('settings:manage');
  });

  it('leaves the data and the audit trail untouched after a denial', async () => {
    const { actor, fixture } = await workspaceFor('VIEWER');
    const before = await h.prisma.client.business.findUniqueOrThrow({
      where: { id: fixture.businessId },
    });

    await api()
      .patch('/api/businesses/current/profile')
      .set(actor.headers)
      .send({ name: 'Renamed By A Viewer', vatRateBp: 0 })
      .expect(403);

    const after = await h.prisma.client.business.findUniqueOrThrow({
      where: { id: fixture.businessId },
    });
    expect(after.name).toBe(before.name);
    expect(after.vatRateBp).toBe(before.vatRateBp);

    // A refused request is not an event that happened.
    const entries = await h.prisma.client.auditLog.findMany({
      where: { businessId: fixture.businessId, action: 'business.updated' },
    });
    expect(entries).toHaveLength(0);
  });
});

describe('a guarded route with no workspace selected', () => {
  it('asks for one rather than falling back to any workspace the user has', async () => {
    const owner = await person('Unselected Owner');
    const created = json<BusinessRow>(
      await api()
        .post('/api/businesses')
        .set(owner.headers)
        .send({ name: 'Unselected Matrix Ltd' })
        .expect(201),
    );
    businessIds.push(created.id);

    const response = json<ErrorResponse>(
      await api().get('/api/businesses/current/members').set(owner.headers).expect(400),
    );
    expect(response.message).toContain('No active workspace');
  });
});

describe('the matrix itself', () => {
  it('gives the owner every permission', () => {
    for (const permission of PERMISSIONS) {
      expect(can('OWNER', permission)).toBe(true);
    }
  });

  it('gives the viewer no permission that changes anything', () => {
    const changing = PERMISSIONS.filter((permission) => !permission.endsWith(':view'));
    for (const permission of changing) {
      expect(can('VIEWER', permission)).toBe(false);
    }
  });

  it('exercises only permissions the shared matrix defines', () => {
    // Keeps the route table honest: if a permission is renamed in shared code,
    // this fails rather than a route quietly becoming unguarded.
    for (const route of routes) {
      expect(PERMISSIONS).toContain(route.permission);
    }
  });
});
