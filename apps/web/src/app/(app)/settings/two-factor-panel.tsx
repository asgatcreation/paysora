'use client';

import { Copy, ShieldCheck, ShieldOff } from 'lucide-react';
import QRCode from 'qrcode';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { attemptAuth, authClient, useSession } from '@/lib/auth-client';

/**
 * Two-step verification, for the signed-in person's own account.
 *
 * Better Auth requires the account password to turn this on or off, which is
 * the right call: someone who walks up to an unlocked laptop should not be
 * able to add their own authenticator or strip the protection off.
 *
 * Backup codes are shown exactly once. They are the way back in when a phone
 * is lost, and there is no second chance to copy them, so the panel says so
 * plainly rather than letting someone click past them.
 */

type Stage =
  | { step: 'idle' }
  | { step: 'password'; intent: 'enable' | 'disable' }
  | { step: 'verify'; qr: string; secret: string; backupCodes: string[] };

/** The shared secret, for someone typing it into an app by hand. */
function secretFrom(totpUri: string): string {
  try {
    return new URL(totpUri).searchParams.get('secret') ?? '';
  } catch {
    return '';
  }
}

export function TwoFactorPanel() {
  const { data: session } = useSession();
  const enabled = Boolean(
    (session?.user as { twoFactorEnabled?: boolean } | undefined)?.twoFactorEnabled,
  );

  const [stage, setStage] = useState<Stage>({ step: 'idle' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  function reset() {
    setStage({ step: 'idle' });
    setPassword('');
    setCode('');
    setError(undefined);
  }

  async function enable() {
    setBusy(true);
    setError(undefined);
    const { outcome, error: enableError } = await attemptAuth(
      () => authClient.twoFactor.enable({ password }),
      'That password is not right.',
    );
    setBusy(false);

    const data = outcome?.data ?? null;
    if (enableError !== undefined || data === null) {
      setError(enableError ?? 'That password is not right.');
      return;
    }

    // Better Auth can run two-factor as an emailed code instead of an
    // authenticator app, and then returns no TOTP secret. Paysora configures
    // the authenticator route, so this branch means the server and this screen
    // have drifted apart — worth saying so rather than rendering a blank QR.
    if (data.method !== 'totp') {
      setError('This account is set up for emailed codes, not an authenticator app.');
      return;
    }

    const qr = await QRCode.toDataURL(data.totpURI, { margin: 1, width: 220 });
    setPassword('');
    setStage({
      step: 'verify',
      qr,
      secret: secretFrom(data.totpURI),
      backupCodes: data.backupCodes,
    });
  }

  async function confirm() {
    setBusy(true);
    setError(undefined);
    const { error: verifyError } = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);

    if (verifyError) {
      setError('That code is not right. Codes change every 30 seconds — try the current one.');
      setCode('');
      return;
    }

    toast.success('Two-step verification is on');
    reset();
  }

  async function disable() {
    setBusy(true);
    setError(undefined);
    const { error: disableError } = await attemptAuth(
      () => authClient.twoFactor.disable({ password }),
      'That password is not right.',
    );
    setBusy(false);

    if (disableError !== undefined) {
      setError(disableError);
      return;
    }

    toast.success('Two-step verification is off');
    reset();
  }

  return (
    <Card>
      <CardHeader
        title="Two-step verification"
        description="An extra code from your phone, on top of your email code."
        action={
          enabled ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-100 px-2.5 py-1 text-xs font-medium text-brand-800 dark:bg-brand-900/60 dark:text-brand-200">
              <ShieldCheck className="size-3.5" aria-hidden />
              On
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              <ShieldOff className="size-3.5" aria-hidden />
              Off
            </span>
          )
        }
      />

      <CardBody className="space-y-4">
        {stage.step === 'idle' ? (
          <>
            <p className="text-sm text-muted">
              {enabled
                ? 'Your account asks for an authenticator code when you sign in.'
                : 'Strongly recommended once you connect a payment account: your keys are only as safe as this login.'}
            </p>
            <Button
              variant={enabled ? 'secondary' : 'primary'}
              onClick={() => setStage({ step: 'password', intent: enabled ? 'disable' : 'enable' })}
            >
              {enabled ? 'Turn off' : 'Turn on'}
            </Button>
          </>
        ) : null}

        {stage.step === 'password' ? (
          <form
            className="max-w-sm space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void (stage.intent === 'enable' ? enable() : disable());
            }}
          >
            <Field
              label="Your account password"
              htmlFor="tfa-password"
              error={error}
              hint="Confirming with a password stops someone at your unlocked laptop changing this."
            >
              <Input
                id="tfa-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" loading={busy}>
                Continue
              </Button>
              <Button type="button" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}

        {stage.step === 'verify' ? (
          <div className="space-y-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              {/* A plain <img>, not next/image: this is a data URL generated
                  in the browser a moment ago, so there is nothing for the
                  image optimiser to fetch, cache or resize. */}
              <img
                src={stage.qr}
                alt="QR code for your authenticator app"
                width={220}
                height={220}
                className="rounded-lg border border-subtle bg-white p-2"
              />
              <div className="min-w-0 flex-1 space-y-3">
                <p className="text-sm text-strong">
                  Scan this with Google Authenticator, Authy or 1Password.
                </p>
                <div>
                  <p className="text-xs text-muted">Or type this code in by hand:</p>
                  <p className="mt-1 break-all rounded-lg surface-sunken px-2.5 py-2 font-mono text-xs text-strong">
                    {stage.secret}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/40">
              <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
                Save these backup codes now
              </p>
              <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">
                Each one works once, and this is the only time they are shown. They are how you get
                in if you lose your phone.
              </p>
              <ul className="mt-2.5 grid grid-cols-2 gap-1.5 font-mono text-xs text-amber-900 dark:text-amber-200 sm:grid-cols-3">
                {stage.backupCodes.map((backup) => (
                  <li key={backup} className="rounded bg-white/70 px-2 py-1 dark:bg-black/30">
                    {backup}
                  </li>
                ))}
              </ul>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(stage.backupCodes.join('\n'))
                    .then(() => toast.success('Backup codes copied'))
                    .catch(() => toast.error('Could not copy. Please write them down.'));
                }}
              >
                <Copy className="size-4" aria-hidden />
                Copy codes
              </Button>
            </div>

            <form
              className="max-w-sm space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                void confirm();
              }}
            >
              <Field
                label="Code from your app"
                htmlFor="tfa-code"
                error={error}
                hint="This proves the app is set up before we rely on it."
              >
                <Input
                  id="tfa-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  pattern="[0-9]{6}"
                  required
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
                  className="text-center text-lg tracking-[0.5em] tabular"
                />
              </Field>
              <div className="flex gap-2">
                <Button type="submit" loading={busy}>
                  Finish
                </Button>
                <Button type="button" variant="ghost" onClick={reset}>
                  Cancel
                </Button>
              </div>
            </form>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
