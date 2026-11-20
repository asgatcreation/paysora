'use client';

import {
  ASSIGNABLE_ROLES,
  ROLES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  can,
  inviteMemberSchema,
  type Role,
} from '@paysora/shared';
import { Clock, Trash2, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { RoleBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/field';
import {
  useActiveBusiness,
  useChangeMemberRole,
  useInviteMember,
  useMembers,
  useRemoveMember,
} from '@/lib/queries';

/**
 * Team management.
 *
 * Every control here is also enforced by the API — this page uses the shared
 * matrix only to decide what to show. Where the API would refuse, the page
 * says why rather than hiding the reason: a message like "A business must have
 * at least one owner" is more useful than a disabled button with no
 * explanation.
 */
export default function TeamPage() {
  const { data: active } = useActiveBusiness();
  const canManage = active !== null && active !== undefined && can(active.role, 'team:manage');

  const { data, isPending } = useMembers(active !== null && active !== undefined);
  const invite = useInviteMember();
  const changeRole = useChangeMemberRole();
  const removeMember = useRemoveMember();

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('STAFF');
  const [inviteError, setInviteError] = useState<string | undefined>(undefined);

  function submitInvite() {
    const parsed = inviteMemberSchema.safeParse({ email, role });
    if (!parsed.success) {
      setInviteError(parsed.error.issues[0]?.message ?? 'Check the address and role.');
      return;
    }

    setInviteError(undefined);
    invite.mutate(parsed.data, {
      onSuccess: (invitation) => {
        toast.success(`Invitation sent to ${invitation.email}`);
        setEmail('');
      },
      onError: (error: Error) => setInviteError(error.message),
    });
  }

  if (!canManage) {
    return (
      <Card>
        <CardHeader title="Team" />
        <CardBody>
          <p className="text-sm text-muted">
            Your role ({active?.role.toLowerCase() ?? 'none'}) cannot manage the team. Ask an owner
            or admin if you need access.
          </p>
        </CardBody>
      </Card>
    );
  }

  const members = data?.members ?? [];
  const invitations = data?.invitations ?? [];
  const owners = members.filter((member) => member.role === 'OWNER' && member.status === 'ACTIVE');

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-strong">Team</h1>
        <p className="mt-1 text-sm text-muted">
          Give each person only the access their job needs. Roles are enforced by the API, not just
          hidden in this screen.
        </p>
      </header>

      <Card>
        <CardHeader
          title="Invite someone"
          description="They get an email with a link that expires in seven days."
        />
        <CardBody>
          <form
            // Explicit track sizes: with `auto` columns the role hint, which
            // is a whole sentence, grew its column and crushed the email box.
            className="grid gap-4 sm:grid-cols-[minmax(14rem,1fr)_11rem_auto] sm:items-start"
            onSubmit={(event) => {
              event.preventDefault();
              submitInvite();
            }}
          >
            <Field label="Email address" htmlFor="invite-email" error={inviteError}>
              <Input
                id="invite-email"
                type="email"
                required
                placeholder="teammate@yourbusiness.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>

            <Field label="Role" htmlFor="invite-role" hint={ROLE_DESCRIPTIONS[role]}>
              <Select
                id="invite-role"
                value={role}
                onChange={(event) => setRole(event.target.value as Role)}
                className="w-full"
              >
                {ASSIGNABLE_ROLES.map((value) => (
                  <option key={value} value={value}>
                    {ROLE_LABELS[value]}
                  </option>
                ))}
              </Select>
            </Field>

            <Button type="submit" loading={invite.isPending} className="sm:mt-6">
              <UserPlus className="size-4" aria-hidden />
              Send invite
            </Button>
          </form>

          <p className="mt-3 text-xs text-muted">
            Owner cannot be invited. An owner is made by promoting an existing member, so a
            workspace always has a real person accountable for its payment keys.
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Members"
          description={isPending ? 'Loading…' : `${String(members.length)} in this workspace`}
        />
        <CardBody className="px-0 py-0">
          {isPending ? (
            <ul className="space-y-2 p-5">
              {[0, 1, 2].map((row) => (
                <li key={row} className="h-14 animate-pulse rounded-lg surface-sunken" />
              ))}
            </ul>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {members.map((member) => {
                const isLastOwner = member.role === 'OWNER' && owners.length === 1;
                return (
                  <li
                    key={member.id}
                    className="flex flex-wrap items-center gap-3 px-5 py-3.5 sm:flex-nowrap"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-strong">
                        {member.user.name}
                        {member.status !== 'ACTIVE' ? (
                          <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-300">
                            {member.status.toLowerCase()}
                          </span>
                        ) : null}
                      </p>
                      <p className="truncate text-sm text-muted">{member.user.email}</p>
                    </div>

                    <Select
                      aria-label={`Role for ${member.user.name}`}
                      value={member.role}
                      disabled={changeRole.isPending}
                      onChange={(event) => {
                        const next = event.target.value as Role;
                        changeRole.mutate(
                          { membershipId: member.id, role: next },
                          {
                            onSuccess: () =>
                              toast.success(`${member.user.name} is now ${ROLE_LABELS[next]}`),
                            // The API is the authority on whether this is
                            // allowed, so show exactly what it said.
                            onError: (error: Error) => toast.error(error.message),
                          },
                        );
                      }}
                      className="w-40"
                    >
                      {ROLES.map((value) => (
                        <option key={value} value={value}>
                          {ROLE_LABELS[value]}
                        </option>
                      ))}
                    </Select>

                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${member.user.name}`}
                      title={
                        isLastOwner
                          ? 'A workspace must keep at least one owner'
                          : `Remove ${member.user.name}`
                      }
                      disabled={removeMember.isPending}
                      onClick={() => {
                        // Removing someone cuts off their access immediately,
                        // so it is confirmed rather than one stray click.
                        const confirmed = window.confirm(
                          `Remove ${member.user.name} from this workspace? They lose access straight away.`,
                        );
                        if (!confirmed) return;
                        removeMember.mutate(member.id, {
                          onSuccess: () => toast.success(`${member.user.name} removed`),
                          onError: (error: Error) => toast.error(error.message),
                        });
                      }}
                      className="text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      {invitations.length > 0 ? (
        <Card>
          <CardHeader title="Pending invitations" description="Not accepted yet." />
          <CardBody className="px-0 py-0">
            <ul className="divide-y divide-[var(--border-subtle)]">
              {invitations.map((invitation) => (
                <li key={invitation.id} className="flex items-center gap-3 px-5 py-3.5">
                  <Clock className="size-4 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-sm text-strong">
                    {invitation.email}
                  </span>
                  <RoleBadge role={invitation.role} />
                  <span className="hidden text-xs text-muted sm:inline">
                    expires {new Date(invitation.expiresAt).toLocaleDateString('en-NG')}
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="What each role can do" />
        <CardBody className="px-0 py-0">
          <ul className="divide-y divide-[var(--border-subtle)]">
            {ROLES.map((value) => (
              <li key={value} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <RoleBadge role={value} />
                <span className="min-w-0 flex-1 text-sm text-muted">
                  {ROLE_DESCRIPTIONS[value]}
                </span>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}
