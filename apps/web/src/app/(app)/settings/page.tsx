'use client';

import { CURRENCIES, can, updateBusinessSchema, type UpdateBusinessInput } from '@paysora/shared';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { TwoFactorPanel } from './two-factor-panel';
import { useActiveBusiness, useBusinessProfile, useUpdateProfile } from '@/lib/queries';

/** The profile fields this form edits, as strings for the inputs. */
interface FormState {
  name: string;
  email: string;
  phone: string;
  address: string;
  website: string;
  tin: string;
  vatRegistered: boolean;
  vatRateBp: string;
  defaultCurrency: string;
  invoiceNumberFormat: string;
  defaultPaymentTermsDays: string;
  invoiceNotes: string;
  brandColor: string;
}

const EMPTY: FormState = {
  name: '',
  email: '',
  phone: '',
  address: '',
  website: '',
  tin: '',
  vatRegistered: false,
  vatRateBp: '750',
  defaultCurrency: 'NGN',
  invoiceNumberFormat: '',
  defaultPaymentTermsDays: '14',
  invoiceNotes: '',
  brandColor: '#0f766e',
};

export default function SettingsPage() {
  const { data: active } = useActiveBusiness();
  const canManage = active !== null && active !== undefined && can(active.role, 'settings:manage');

  const { data: profile, isPending } = useBusinessProfile(active !== null && active !== undefined);
  const update = useUpdateProfile();

  const [form, setForm] = useState<FormState>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Fill the form once the profile arrives, and again if it changes elsewhere.
  useEffect(() => {
    if (!profile) return;
    setForm({
      name: profile.name,
      email: profile.email ?? '',
      phone: profile.phone ?? '',
      address: profile.address ?? '',
      website: profile.website ?? '',
      tin: profile.tin ?? '',
      vatRegistered: profile.vatRegistered,
      vatRateBp: String(profile.vatRateBp),
      defaultCurrency: profile.defaultCurrency,
      invoiceNumberFormat: profile.invoiceNumberFormat,
      defaultPaymentTermsDays: String(profile.defaultPaymentTermsDays),
      invoiceNotes: profile.invoiceNotes ?? '',
      brandColor: profile.brandColor ?? '#0f766e',
    });
  }, [profile]);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  function submit() {
    if (!profile) return;

    // Only the fields this person actually changed are sent.
    //
    // The API records an audit entry holding exactly the fields a request
    // touched, with their previous values. Posting the whole form on every
    // save would make each entry a full snapshot, and the trail would no
    // longer answer the question it exists to answer: what changed, and who
    // changed it.
    //
    // An empty text box means "no value", not an empty string, so a cleared
    // field is left out rather than sent as '' — the shared schema rejects ''
    // for an email, and rightly so.
    const candidate: Record<string, unknown> = {};

    const text = (value: string) => (value.trim().length > 0 ? value.trim() : null);

    if (form.name !== profile.name) candidate['name'] = form.name;
    if (form.vatRegistered !== profile.vatRegistered) {
      candidate['vatRegistered'] = form.vatRegistered;
    }
    if (Number(form.vatRateBp) !== profile.vatRateBp) {
      candidate['vatRateBp'] = Number(form.vatRateBp);
    }
    if (form.defaultCurrency !== profile.defaultCurrency) {
      candidate['defaultCurrency'] = form.defaultCurrency;
    }
    if (form.invoiceNumberFormat !== profile.invoiceNumberFormat) {
      candidate['invoiceNumberFormat'] = form.invoiceNumberFormat;
    }
    if (Number(form.defaultPaymentTermsDays) !== profile.defaultPaymentTermsDays) {
      candidate['defaultPaymentTermsDays'] = Number(form.defaultPaymentTermsDays);
    }
    if (text(form.brandColor) !== profile.brandColor) {
      candidate['brandColor'] = form.brandColor;
    }

    for (const key of ['email', 'phone', 'address', 'website', 'tin', 'invoiceNotes'] as const) {
      const next = text(form[key]);
      if (next !== profile[key] && next !== null) candidate[key] = next;
    }

    if (Object.keys(candidate).length === 0) {
      toast.info('Nothing to save — no changes yet.');
      return;
    }

    const parsed = updateBusinessSchema.safeParse(candidate);
    if (!parsed.success) {
      const found: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const path = issue.path.join('.');
        found[path] ??= issue.message;
      }
      setErrors(found);
      toast.error('Please fix the highlighted fields.');
      return;
    }

    setErrors({});
    update.mutate(parsed.data satisfies UpdateBusinessInput, {
      onSuccess: () => toast.success('Settings saved'),
      onError: (error: Error) => toast.error(error.message),
    });
  }

  if (!canManage) {
    return (
      <Card>
        <CardHeader title="Settings" />
        <CardBody>
          <p className="text-sm text-muted">
            Your role ({active?.role.toLowerCase() ?? 'none'}) cannot change business settings. Ask
            an owner or admin.
          </p>
        </CardBody>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-strong">Settings</h1>
        <p className="mt-1 text-sm text-muted">
          These details appear on the invoices and receipts your clients receive.
        </p>
      </header>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="space-y-6"
      >
        <Card>
          <CardHeader title="Business details" />
          <CardBody className="grid gap-4 sm:grid-cols-2">
            <Field label="Business name" htmlFor="name" error={errors['name']}>
              <Input
                id="name"
                value={form.name}
                disabled={isPending}
                onChange={(event) => set('name', event.target.value)}
              />
            </Field>

            <Field label="Email on invoices" htmlFor="email" error={errors['email']}>
              <Input
                id="email"
                type="email"
                value={form.email}
                disabled={isPending}
                onChange={(event) => set('email', event.target.value)}
              />
            </Field>

            <Field label="Phone" htmlFor="phone" error={errors['phone']}>
              <Input
                id="phone"
                value={form.phone}
                placeholder="+234…"
                disabled={isPending}
                onChange={(event) => set('phone', event.target.value)}
              />
            </Field>

            <Field label="Website" htmlFor="website" error={errors['website']}>
              <Input
                id="website"
                value={form.website}
                disabled={isPending}
                onChange={(event) => set('website', event.target.value)}
              />
            </Field>

            <div className="sm:col-span-2">
              <Field label="Address" htmlFor="address" error={errors['address']}>
                <Textarea
                  id="address"
                  rows={2}
                  value={form.address}
                  disabled={isPending}
                  onChange={(event) => set('address', event.target.value)}
                />
              </Field>
            </div>

            <Field
              label="Brand colour"
              htmlFor="brandColor"
              error={errors['brandColor']}
              hint="Used on your invoices and payment pages."
            >
              <div className="flex items-center gap-2">
                <input
                  id="brandColor"
                  type="color"
                  value={form.brandColor}
                  disabled={isPending}
                  onChange={(event) => set('brandColor', event.target.value)}
                  className="size-10 shrink-0 cursor-pointer rounded-lg border border-subtle bg-transparent"
                />
                <Input
                  aria-label="Brand colour hex code"
                  value={form.brandColor}
                  disabled={isPending}
                  onChange={(event) => set('brandColor', event.target.value)}
                  className="tabular"
                />
              </div>
            </Field>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Tax"
            description="Nigeria's VAT is 7.5%. Rates are stored in basis points, so 750 means 7.5% exactly — never a rounded decimal."
          />
          <CardBody className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Tax identification number (TIN)"
              htmlFor="tin"
              error={errors['tin']}
              hint="Required on invoices to most registered companies."
            >
              <Input
                id="tin"
                value={form.tin}
                disabled={isPending}
                onChange={(event) => set('tin', event.target.value)}
                className="tabular"
              />
            </Field>

            <Field
              label="VAT rate (basis points)"
              htmlFor="vatRateBp"
              error={errors['vatRateBp']}
              hint={`${(Number(form.vatRateBp) / 100).toFixed(2)}%`}
            >
              <Input
                id="vatRateBp"
                type="number"
                min={0}
                max={10000}
                step={1}
                value={form.vatRateBp}
                disabled={isPending}
                onChange={(event) => set('vatRateBp', event.target.value)}
                className="tabular"
              />
            </Field>

            <label className="flex items-start gap-2 text-sm text-strong sm:col-span-2">
              <input
                type="checkbox"
                checked={form.vatRegistered}
                disabled={isPending}
                onChange={(event) => set('vatRegistered', event.target.checked)}
                className="mt-0.5 size-4 rounded border-subtle"
              />
              <span>
                This business is registered for VAT
                <span className="block text-xs text-muted">
                  When off, invoices are issued without VAT.
                </span>
              </span>
            </label>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Invoicing" />
          <CardBody className="grid gap-4 sm:grid-cols-2">
            <Field label="Default currency" htmlFor="defaultCurrency">
              <Select
                id="defaultCurrency"
                value={form.defaultCurrency}
                disabled={isPending}
                onChange={(event) => set('defaultCurrency', event.target.value)}
              >
                {CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </Select>
            </Field>

            <Field
              label="Payment terms (days)"
              htmlFor="defaultPaymentTermsDays"
              error={errors['defaultPaymentTermsDays']}
            >
              <Input
                id="defaultPaymentTermsDays"
                type="number"
                min={0}
                max={365}
                value={form.defaultPaymentTermsDays}
                disabled={isPending}
                onChange={(event) => set('defaultPaymentTermsDays', event.target.value)}
                className="tabular"
              />
            </Field>

            <Field
              label="Invoice number format"
              htmlFor="invoiceNumberFormat"
              error={errors['invoiceNumberFormat']}
              hint="{YYYY} becomes the year, {0000} a padded counter."
            >
              <Input
                id="invoiceNumberFormat"
                value={form.invoiceNumberFormat}
                disabled={isPending}
                onChange={(event) => set('invoiceNumberFormat', event.target.value)}
                className="tabular"
              />
            </Field>

            <div className="sm:col-span-2">
              <Field
                label="Notes on every invoice"
                htmlFor="invoiceNotes"
                error={errors['invoiceNotes']}
                hint="Bank details, thanks, or your terms."
              >
                <Textarea
                  id="invoiceNotes"
                  rows={3}
                  value={form.invoiceNotes}
                  disabled={isPending}
                  onChange={(event) => set('invoiceNotes', event.target.value)}
                />
              </Field>
            </div>
          </CardBody>
        </Card>

        <div className="flex items-center justify-end gap-3">
          <Button type="submit" size="lg" loading={update.isPending} disabled={isPending}>
            Save changes
          </Button>
        </div>
      </form>

      <TwoFactorPanel />
    </div>
  );
}
