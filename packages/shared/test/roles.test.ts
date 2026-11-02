import { describe, expect, it } from 'vitest';

import {
  PERMISSIONS,
  ROLES,
  type Permission,
  type Role,
  can,
  canAll,
  canAny,
  isRole,
  permissionsFor,
  wouldLeaveBusinessWithoutOwner,
} from '../src/roles';

describe('the permission matrix', () => {
  it('covers every role', () => {
    for (const role of ROLES) {
      expect(permissionsFor(role)).toBeDefined();
    }
  });

  it('grants an owner everything', () => {
    for (const permission of PERMISSIONS) {
      expect(can('OWNER', permission)).toBe(true);
    }
  });

  it('rejects an unknown role or permission safely', () => {
    expect(isRole('OWNER')).toBe(true);
    expect(isRole('SUPERUSER')).toBe(false);
    expect(isRole(null)).toBe(false);
    expect(can('VIEWER', 'not:a:permission' as Permission)).toBe(false);
  });

  // -------------------------------------------------------------------------
  // The constraints that protect money. These are stated in the brief, so they
  // get tested one by one rather than as a loop — a failure should name the
  // exact rule that broke.
  // -------------------------------------------------------------------------

  it('lets ONLY an owner connect or rotate payment provider keys', () => {
    expect(can('OWNER', 'provider_keys:manage')).toBe(true);
    for (const role of ['ADMIN', 'ACCOUNTANT', 'STAFF', 'VIEWER'] as const) {
      expect(can(role, 'provider_keys:manage')).toBe(false);
    }
  });

  it('lets ONLY an owner issue a refund', () => {
    expect(can('OWNER', 'refund:issue')).toBe(true);
    for (const role of ['ADMIN', 'ACCOUNTANT', 'STAFF', 'VIEWER'] as const) {
      expect(can(role, 'refund:issue')).toBe(false);
    }
  });

  it('lets ONLY an owner delete the business', () => {
    expect(can('OWNER', 'business:delete')).toBe(true);
    for (const role of ['ADMIN', 'ACCOUNTANT', 'STAFF', 'VIEWER'] as const) {
      expect(can(role, 'business:delete')).toBe(false);
    }
  });

  it('lets staff create and send invoices but never void or write them off', () => {
    expect(canAll('STAFF', ['invoice:create', 'invoice:send'])).toBe(true);
    expect(can('STAFF', 'invoice:void')).toBe(false);
    expect(can('STAFF', 'invoice:write_off')).toBe(false);
  });

  it('does not let staff see the ledger or the reports', () => {
    expect(can('STAFF', 'ledger:view')).toBe(false);
    expect(can('STAFF', 'report:view')).toBe(false);
  });

  it('gives an accountant read access to the books and no write access', () => {
    expect(
      canAll('ACCOUNTANT', ['ledger:view', 'report:view', 'export:create', 'invoice:view']),
    ).toBe(true);
    for (const permission of [
      'invoice:create',
      'invoice:send',
      'invoice:void',
      'invoice:write_off',
      'refund:issue',
      'payment:mark_offline',
      'client:manage',
      'catalogue:manage',
      'settings:manage',
      'team:manage',
      'provider_keys:manage',
    ] as const) {
      expect(can('ACCOUNTANT', permission)).toBe(false);
    }
  });

  it('gives a viewer read-only access and nothing more', () => {
    expect(canAll('VIEWER', ['invoice:view', 'report:view'])).toBe(true);
    expect(permissionsFor('VIEWER')).toHaveLength(2);
    expect(can('VIEWER', 'ledger:view')).toBe(false);
    expect(can('VIEWER', 'invoice:create')).toBe(false);
  });

  it('lets an admin run the business but not touch keys or refunds', () => {
    expect(canAll('ADMIN', ['team:manage', 'settings:manage', 'invoice:void', 'ledger:view'])).toBe(
      true,
    );
    expect(canAny('ADMIN', ['provider_keys:manage', 'refund:issue', 'apikey:manage'])).toBe(false);
  });

  it('never lets a non-owner manage API keys', () => {
    for (const role of ['ADMIN', 'ACCOUNTANT', 'STAFF', 'VIEWER'] as const) {
      expect(can(role, 'apikey:manage')).toBe(false);
    }
  });

  // Exhaustive snapshot of the whole matrix, so any accidental widening of a
  // role's powers shows up as a failing test rather than slipping through.
  it('matches the documented matrix exactly', () => {
    const expected: Record<Role, number> = {
      OWNER: PERMISSIONS.length,
      ADMIN: 17,
      ACCOUNTANT: 5,
      STAFF: 7,
      VIEWER: 2,
    };
    for (const role of ROLES) {
      expect(permissionsFor(role)).toHaveLength(expected[role]);
    }
  });
});

describe('wouldLeaveBusinessWithoutOwner()', () => {
  it('blocks demoting the only owner', () => {
    expect(wouldLeaveBusinessWithoutOwner(['OWNER', 'STAFF'], 0, 'ADMIN')).toBe(true);
  });

  it('blocks removing the only owner', () => {
    expect(wouldLeaveBusinessWithoutOwner(['OWNER', 'STAFF'], 0, null)).toBe(true);
  });

  it('allows demoting one of two owners', () => {
    expect(wouldLeaveBusinessWithoutOwner(['OWNER', 'OWNER'], 0, 'ADMIN')).toBe(false);
  });

  it('allows removing a non-owner', () => {
    expect(wouldLeaveBusinessWithoutOwner(['OWNER', 'STAFF'], 1, null)).toBe(false);
  });

  it('allows promoting someone to owner', () => {
    expect(wouldLeaveBusinessWithoutOwner(['OWNER', 'STAFF'], 1, 'OWNER')).toBe(false);
  });
});
