'use client';

import { CURRENCIES, createBusinessSchema } from '@paysora/shared';
import { ArrowLeft, Briefcase, User } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Wordmark } from '@/components/brand';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { useBusinesses, useCreateBusiness } from '@/lib/queries';

/**
 * Creating a workspace.
 *
 * Three questions, no more. Everything else — logo, address, tax number,
 * invoice numbering — is a sensible default that can be changed in settings,
 * because the fastest way to lose someone is to ask for their TIN before they
 * have seen the product do anything.
 *
 * The form validates with the very same Zod schema the API validates with, so
 * the two cannot disagree about what is acceptable.
 */
export default function OnboardingPage() {
  const router = useRouter();
  const createBusiness = useCreateBusiness();
  const { data: businesses } = useBusinesses();

  const [name, setName] = useState('');
  const [type, setType] = useState<'FREELANCER' | 'BUSINESS'>('FREELANCER');
  const [currency, setCurrency] = useState<(typeof CURRENCIES)[number]>('NGN');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);

  const hasWorkspaces = (businesses?.length ?? 0) > 0;

  function submit() {
    const parsed = createBusinessSchema.safeParse({
      name,
      type,
      defaultCurrency: currency,
    });

    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? 'Please check this form.');
      return;
    }

    setFieldError(undefined);
    createBusiness.mutate(parsed.data, {
      onSuccess: (business) => {
        toast.success(`${business.name} is ready`);
        router.push('/dashboard');
      },
      onError: (error: Error) => toast.error(error.message),
    });
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <Wordmark />
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-start justify-center px-4 pb-10 sm:items-center">
        <div className="w-full max-w-md">
          {hasWorkspaces ? (
            <Link
              href="/dashboard"
              className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-strong"
            >
              <ArrowLeft className="size-4" aria-hidden />
              Back to {businesses?.[0]?.name ?? 'your workspace'}
            </Link>
          ) : null}

          <div className="surface rounded-xl border border-subtle p-6">
            <h1 className="text-xl font-semibold text-strong">
              {hasWorkspaces ? 'Create another workspace' : 'Set up your workspace'}
            </h1>
            <p className="mt-1 text-sm text-muted">
              A workspace holds one business&rsquo;s invoices, clients and books. You can create
              more later.
            </p>

            <form
              className="mt-5 space-y-5"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <Field
                label="Business name"
                htmlFor="name"
                error={fieldError}
                hint="This is what your clients see on invoices."
              >
                <Input
                  id="name"
                  name="name"
                  autoFocus
                  required
                  placeholder="Ada Studios"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </Field>

              <fieldset>
                <legend className="mb-2 block text-sm font-medium text-strong">
                  How do you work?
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  <TypeOption
                    selected={type === 'FREELANCER'}
                    onSelect={() => setType('FREELANCER')}
                    Icon={User}
                    title="On my own"
                    description="Freelancer or sole trader"
                  />
                  <TypeOption
                    selected={type === 'BUSINESS'}
                    onSelect={() => setType('BUSINESS')}
                    Icon={Briefcase}
                    title="A business"
                    description="Registered company or agency"
                  />
                </div>
              </fieldset>

              <Field
                label="Currency you invoice in"
                htmlFor="currency"
                hint="You can still send an invoice in another currency."
              >
                <Select
                  id="currency"
                  name="currency"
                  value={currency}
                  onChange={(event) =>
                    setCurrency(event.target.value as (typeof CURRENCIES)[number])
                  }
                >
                  {CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </Select>
              </Field>

              <Button type="submit" size="lg" className="w-full" loading={createBusiness.isPending}>
                Create workspace
              </Button>
            </form>
          </div>

          <p className="mt-4 text-center text-xs text-muted">
            Your VAT rate starts at Nigeria&rsquo;s 7.5% and invoices are due in 14 days. Both are
            yours to change.
          </p>
        </div>
      </main>
    </div>
  );
}

function TypeOption({
  selected,
  onSelect,
  Icon,
  title,
  description,
}: {
  selected: boolean;
  onSelect: () => void;
  Icon: typeof User;
  title: string;
  description: string;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'rounded-lg border p-3 text-left transition-colors',
        selected
          ? 'border-brand-600 bg-brand-50 dark:bg-brand-900/30'
          : 'border-subtle hover:surface-sunken',
      )}
    >
      <Icon
        className={cn('size-5', selected ? 'text-brand-700 dark:text-brand-300' : 'text-muted')}
        aria-hidden
      />
      <span className="mt-2 block text-sm font-medium text-strong">{title}</span>
      <span className="block text-xs text-muted">{description}</span>
    </button>
  );
}
