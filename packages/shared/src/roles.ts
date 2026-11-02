/**
 * Roles and permissions.
 *
 * One matrix, in shared code, used by both the API guards and the web UI — so
 * the two can never disagree about who is allowed to do what. The API is still
 * the enforcement point; the web app uses this only to decide what to show.
 *
 * The constraints that matter most, and which the tests assert explicitly:
 *   - only an OWNER may connect or rotate a business's payment provider keys;
 *   - only an OWNER may issue a refund;
 *   - STAFF may create and send invoices but may not void or write them off;
 *   - ACCOUNTANT may read everything financial and change nothing.
 */

export const ROLES = ['OWNER', 'ADMIN', 'ACCOUNTANT', 'STAFF', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  // Money — the dangerous ones.
  'provider_keys:manage',
  'refund:issue',
  'payment:mark_offline',
  'invoice:void',
  'invoice:write_off',

  // Day-to-day selling.
  'invoice:view',
  'invoice:create',
  'invoice:send',
  'quote:manage',
  'client:manage',
  'catalogue:manage',
  'payment_link:manage',

  // Books and reporting.
  'ledger:view',
  'report:view',
  'export:create',

  // Administration.
  'team:manage',
  'settings:manage',
  'apikey:manage',
  'webhook:manage',
  'audit:view',
  'business:delete',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/**
 * The matrix. Deliberately written out in full rather than derived from role
 * hierarchy: a reader can see exactly what each role can do, and a reviewer can
 * diff a single line when it changes.
 */
const MATRIX: Record<Role, readonly Permission[]> = {
  OWNER: [...PERMISSIONS],

  ADMIN: [
    'payment:mark_offline',
    'invoice:void',
    'invoice:write_off',
    'invoice:view',
    'invoice:create',
    'invoice:send',
    'quote:manage',
    'client:manage',
    'catalogue:manage',
    'payment_link:manage',
    'ledger:view',
    'report:view',
    'export:create',
    'team:manage',
    'settings:manage',
    'webhook:manage',
    'audit:view',
  ],

  ACCOUNTANT: ['invoice:view', 'ledger:view', 'report:view', 'export:create', 'audit:view'],

  STAFF: [
    'invoice:view',
    'invoice:create',
    'invoice:send',
    'quote:manage',
    'client:manage',
    'payment_link:manage',
    'payment:mark_offline',
  ],

  VIEWER: ['invoice:view', 'report:view'],
};

// Written out rather than built with Object.fromEntries, which loses the key
// types and would need an unsafe cast to get them back.
const MATRIX_SETS = {
  OWNER: new Set(MATRIX.OWNER),
  ADMIN: new Set(MATRIX.ADMIN),
  ACCOUNTANT: new Set(MATRIX.ACCOUNTANT),
  STAFF: new Set(MATRIX.STAFF),
  VIEWER: new Set(MATRIX.VIEWER),
} satisfies Record<Role, ReadonlySet<Permission>>;

/** Does this role have this permission? */
export function can(role: Role, permission: Permission): boolean {
  return MATRIX_SETS[role].has(permission);
}

export function canAll(role: Role, permissions: readonly Permission[]): boolean {
  return permissions.every((permission) => can(role, permission));
}

export function canAny(role: Role, permissions: readonly Permission[]): boolean {
  return permissions.some((permission) => can(role, permission));
}

export function permissionsFor(role: Role): readonly Permission[] {
  return MATRIX[role];
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

/** Human labels for the team-management UI. */
export const ROLE_LABELS: Record<Role, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  ACCOUNTANT: 'Accountant',
  STAFF: 'Sales / Staff',
  VIEWER: 'Viewer',
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  OWNER: 'Full control, including payment provider keys, refunds and deleting the business.',
  ADMIN: 'Runs the business day to day. Cannot connect payment keys or issue refunds.',
  ACCOUNTANT: 'Read-only access to invoices, the ledger, reports and exports.',
  STAFF: 'Creates and sends invoices and quotes. Cannot void, write off or see the ledger.',
  VIEWER: 'Read-only access to invoices and reports.',
};

/**
 * A business must always keep at least one owner, so the last owner can neither
 * be removed nor demoted. Callers use this before applying a membership change.
 */
export function wouldLeaveBusinessWithoutOwner(
  currentRoles: readonly Role[],
  changingIndex: number,
  newRole: Role | null,
): boolean {
  const remaining = currentRoles.filter((_, index) => index !== changingIndex);
  if (newRole !== null) remaining.push(newRole);
  return !remaining.includes('OWNER');
}
