'use client';

import { ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { attemptAuth, authClient } from '@/lib/auth-client';

/**
 * The second factor.
 *
 * Reached only when sign-in returned `twoFactorRedirect`, which means the
 * first factor passed but no session has been issued yet. A backup code is
 * accepted here too, because an authenticator app lives on a phone and phones
 * get lost.
 */
export default function TwoFactorPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'totp' | 'backup'>('totp');
  const [value, setValue] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  async function submit() {
    setBusy(true);
    setError(undefined);

    const { error: failure } = await attemptAuth(
      () =>
        mode === 'totp'
          ? authClient.twoFactor.verifyTotp({ code: value, trustDevice })
          : authClient.twoFactor.verifyBackupCode({ code: value, trustDevice }),
      mode === 'totp'
        ? 'That code is not right. Codes change every 30 seconds — try the current one.'
        : 'That backup code is not valid, or it has already been used.',
    );

    setBusy(false);

    if (failure !== undefined) {
      setError(failure);
      setValue('');
      return;
    }

    router.push('/');
  }

  return (
    <div className="surface rounded-xl border border-subtle p-6">
      <ShieldCheck className="size-6 text-brand-600 dark:text-brand-400" aria-hidden />
      <h1 className="mt-3 text-xl font-semibold text-strong">Two-step verification</h1>
      <p className="mt-1 text-sm text-muted">
        {mode === 'totp'
          ? 'Open your authenticator app and enter the current code.'
          : 'Enter one of the backup codes you saved when you turned this on.'}
      </p>

      <form
        className="mt-5 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field
          label={mode === 'totp' ? 'Authenticator code' : 'Backup code'}
          htmlFor="factor"
          error={error}
        >
          <Input
            id="factor"
            name="factor"
            autoComplete="one-time-code"
            autoFocus
            required
            {...(mode === 'totp'
              ? { inputMode: 'numeric' as const, maxLength: 6, pattern: '[0-9]{6}' }
              : {})}
            value={value}
            onChange={(event) =>
              setValue(
                mode === 'totp' ? event.target.value.replace(/\D/g, '') : event.target.value.trim(),
              )
            }
            className={mode === 'totp' ? 'text-center text-lg tracking-[0.5em] tabular' : 'tabular'}
          />
        </Field>

        <label className="flex items-start gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={trustDevice}
            onChange={(event) => setTrustDevice(event.target.checked)}
            className="mt-0.5 size-4 rounded border-subtle"
          />
          Trust this device for 60 days
        </label>

        <Button type="submit" size="lg" loading={busy} className="w-full">
          Verify
        </Button>
      </form>

      <button
        type="button"
        onClick={() => {
          setMode(mode === 'totp' ? 'backup' : 'totp');
          setValue('');
          setError(undefined);
        }}
        className="mt-4 w-full text-center text-sm text-brand-700 hover:underline dark:text-brand-300"
      >
        {mode === 'totp' ? 'Use a backup code instead' : 'Use my authenticator app instead'}
      </button>
    </div>
  );
}
