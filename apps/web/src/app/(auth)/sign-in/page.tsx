'use client';

import { ArrowLeft, Mail } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { attemptAuth, authClient } from '@/lib/auth-client';

/**
 * Sign-in by one-time code.
 *
 * There is no password field, deliberately. A six-digit code to an address the
 * person already controls proves the same thing as a password without asking a
 * sole trader to invent and remember one, and it removes a whole class of
 * credential-stuffing risk from a product that holds payment keys.
 *
 * The same flow signs up a new person: Better Auth creates the account on the
 * first verified code, so there is only one door.
 */

const GOOGLE_ENABLED = Boolean(process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID);

type Stage = 'email' | 'code';

export default function SignInPage() {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const codeInput = useRef<HTMLInputElement>(null);

  async function sendCode(address: string) {
    setBusy(true);
    setError(undefined);
    const { error: sendError } = await attemptAuth(
      () => authClient.emailOtp.sendVerificationOtp({ email: address, type: 'sign-in' }),
      'We could not send a code to that address.',
    );
    setBusy(false);

    if (sendError !== undefined) {
      setError(sendError);
      return;
    }

    setStage('code');
    toast.success(`Code sent to ${address}`);
    // Without this the person has to find the new field themselves.
    requestAnimationFrame(() => codeInput.current?.focus());
  }

  async function verifyCode() {
    setBusy(true);
    setError(undefined);
    const { outcome, error: verifyError } = await attemptAuth(
      () => authClient.signIn.emailOtp({ email, otp: code }),
      'That code is not right, or it has expired.',
    );
    setBusy(false);

    if (verifyError !== undefined) {
      setError(verifyError);
      setCode('');
      codeInput.current?.focus();
      return;
    }

    // Someone with two-factor turned on is not signed in yet: Better Auth
    // asks for the authenticator code before issuing a session.
    const data = outcome?.data ?? null;
    if (data !== null && 'twoFactorRedirect' in data && data.twoFactorRedirect === true) {
      router.push('/two-factor');
      return;
    }

    router.push('/');
  }

  if (stage === 'code') {
    return (
      <div className="surface rounded-xl border border-subtle p-6">
        <button
          type="button"
          onClick={() => {
            setStage('email');
            setCode('');
            setError(undefined);
          }}
          className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-strong"
        >
          <ArrowLeft className="size-4" aria-hidden />
          Use a different address
        </button>

        <h1 className="text-xl font-semibold text-strong">Enter your code</h1>
        <p className="mt-1 text-sm text-muted">
          We sent a six-digit code to <span className="font-medium text-strong">{email}</span>. It
          expires in ten minutes.
        </p>

        <form
          className="mt-5 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void verifyCode();
          }}
        >
          <Field label="Six-digit code" htmlFor="code" error={error}>
            <Input
              ref={codeInput}
              id="code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              // The browser can fill this straight from the email on mobile.
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
              aria-describedby={error === undefined ? undefined : 'code-error'}
              className="text-center text-lg tracking-[0.5em] tabular"
            />
          </Field>

          <Button type="submit" size="lg" loading={busy} className="w-full" disabled={busy}>
            Sign in
          </Button>
        </form>

        <button
          type="button"
          onClick={() => void sendCode(email)}
          disabled={busy}
          className="mt-4 w-full text-center text-sm text-brand-700 hover:underline disabled:opacity-50 dark:text-brand-300"
        >
          Send another code
        </button>
      </div>
    );
  }

  return (
    <div className="surface rounded-xl border border-subtle p-6">
      <h1 className="text-xl font-semibold text-strong">Sign in to Paysora</h1>
      <p className="mt-1 text-sm text-muted">
        New here? Use the same form — we will create your account.
      </p>

      <form
        className="mt-5 space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void sendCode(email.trim().toLowerCase());
        }}
      >
        <Field label="Email address" htmlFor="email" error={error}>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            autoFocus
            required
            placeholder="you@yourbusiness.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-describedby={error === undefined ? undefined : 'email-error'}
          />
        </Field>

        <Button type="submit" size="lg" loading={busy} className="w-full">
          <Mail className="size-4" aria-hidden />
          Email me a code
        </Button>
      </form>

      {GOOGLE_ENABLED ? (
        <>
          <div className="my-5 flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-current opacity-20" />
            or
            <span className="h-px flex-1 bg-current opacity-20" />
          </div>

          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="w-full"
            onClick={() => {
              void authClient.signIn.social({ provider: 'google', callbackURL: '/' });
            }}
          >
            <GoogleMark />
            Continue with Google
          </Button>
        </>
      ) : null}
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.4a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.6-5.2 3.6-8.8Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3a7.2 7.2 0 0 1-4 1.1 7.1 7.1 0 0 1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24Z"
      />
      <path fill="#FBBC05" d="M5.4 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.4a12 12 0 0 0 0 10.8l4-3.1Z" />
      <path
        fill="#EA4335"
        d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1A7.1 7.1 0 0 1 12 4.8Z"
      />
    </svg>
  );
}
