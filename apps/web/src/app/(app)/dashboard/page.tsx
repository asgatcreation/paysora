'use client';

import { can } from '@paysora/shared';
import { CheckCircle2, Circle, KeyRound, Receipt, UserPlus, Wallet } from 'lucide-react';
import Link from 'next/link';

import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { RoleBadge } from '@/components/ui/badge';
import { useActiveBusiness, useBusinessProfile, type OnboardingStep } from '@/lib/queries';

/**
 * The overview.
 *
 * Honest about its own state: there are no invoices yet because invoicing is
 * the next milestone, so rather than inventing numbers it shows the setup
 * checklist the API already tracks and says plainly what is coming.
 */

const STEP_COPY: Record<OnboardingStep['step'], { title: string; description: string }> = {
  PROFILE: {
    title: 'Finish your business profile',
    description: 'Your address and tax details appear on every invoice you send.',
  },
  CONNECT_PROVIDER: {
    title: 'Connect your payment account',
    description:
      'Paystack or Flutterwave, using your own keys. Payments land in your account, never ours.',
  },
  FIRST_CLIENT: {
    title: 'Add your first client',
    description: 'Save their details once and reuse them on every invoice.',
  },
  FIRST_INVOICE: {
    title: 'Send your first invoice',
    description: 'Card, bank transfer or USSD, with a receipt sent automatically on payment.',
  },
};

export default function DashboardPage() {
  const { data: active } = useActiveBusiness();
  const { data: profile, isPending } = useBusinessProfile(active !== null && active !== undefined);

  const steps = profile?.onboardingSteps ?? [];
  const done = steps.filter((step) => step.completedAt !== null).length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-strong">
            {active?.name ?? 'Overview'}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {active === null || active === undefined
              ? 'Choose a workspace to get started.'
              : 'Here is what is set up, and what is left.'}
          </p>
        </div>
        {active ? <RoleBadge role={active.role} /> : null}
      </header>

      <Card>
        <CardHeader
          title="Getting set up"
          description={
            isPending ? 'Loading…' : `${String(done)} of ${String(steps.length)} steps done`
          }
        />
        <CardBody className="space-y-1">
          {isPending ? (
            <ul className="space-y-3">
              {[0, 1, 2, 3].map((row) => (
                <li key={row} className="h-12 animate-pulse rounded-lg surface-sunken" />
              ))}
            </ul>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {steps.map((step) => {
                const copy = STEP_COPY[step.step];
                const complete = step.completedAt !== null;
                return (
                  <li key={step.id} className="flex items-start gap-3 py-3">
                    {complete ? (
                      <CheckCircle2
                        className="mt-0.5 size-5 shrink-0 text-brand-600 dark:text-brand-400"
                        aria-hidden
                      />
                    ) : (
                      <Circle className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-strong">{copy.title}</p>
                      <p className="text-sm text-muted">{copy.description}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        {active !== null && active !== undefined && can(active.role, 'settings:manage') ? (
          <QuickAction
            href="/settings"
            Icon={Receipt}
            title="Business profile"
            description="Tax details, invoice numbering and payment terms."
          />
        ) : null}

        {active !== null && active !== undefined && can(active.role, 'team:manage') ? (
          <QuickAction
            href="/team"
            Icon={UserPlus}
            title="Invite your team"
            description="Give each person only the access their job needs."
          />
        ) : null}

        <ComingSoon
          Icon={KeyRound}
          title="Payment keys"
          description="Connect Paystack or Flutterwave with your own sandbox keys, encrypted at rest."
        />
        <ComingSoon
          Icon={Wallet}
          title="Invoices and the ledger"
          description="Every payment posted as balanced double-entry journal lines."
        />
      </div>
    </div>
  );
}

function QuickAction({
  href,
  Icon,
  title,
  description,
}: {
  href: '/settings' | '/team';
  Icon: typeof Receipt;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="surface flex gap-3 rounded-xl border border-subtle p-4 transition-colors hover:surface-sunken"
    >
      <Icon className="size-5 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-strong">{title}</span>
        <span className="block text-sm text-muted">{description}</span>
      </span>
    </Link>
  );
}

function ComingSoon({
  Icon,
  title,
  description,
}: {
  Icon: typeof Receipt;
  title: string;
  description: string;
}) {
  return (
    <div className="flex gap-3 rounded-xl border border-dashed border-subtle p-4 opacity-70">
      <Icon className="size-5 shrink-0 text-muted" aria-hidden />
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-medium text-strong">
          {title}
          <span className="text-[10px] uppercase tracking-wide text-muted">soon</span>
        </p>
        <p className="text-sm text-muted">{description}</p>
      </div>
    </div>
  );
}
