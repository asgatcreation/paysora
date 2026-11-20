'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { Logo } from '@/components/brand';
import { useSession } from '@/lib/auth-client';
import { useBusinesses } from '@/lib/queries';

/**
 * The front door, which only decides where someone belongs.
 *
 * Not signed in → sign in. Signed in with no workspace → onboarding. Signed in
 * with a workspace → the dashboard. Doing this on the client rather than in
 * middleware keeps one source of truth: the API decides what a session can
 * see, and the web app never guesses from a cookie it cannot verify.
 */
export default function RootPage() {
  const router = useRouter();
  const { data: session, isPending: sessionPending } = useSession();
  const signedIn = Boolean(session?.user);
  const { data: businesses, isPending: businessesPending } = useBusinesses();

  useEffect(() => {
    if (sessionPending) return;

    if (!signedIn) {
      router.replace('/sign-in');
      return;
    }

    if (businessesPending || businesses === undefined) return;

    router.replace(businesses.length === 0 ? '/onboarding' : '/dashboard');
  }, [sessionPending, signedIn, businessesPending, businesses, router]);

  return (
    <div className="flex min-h-dvh items-center justify-center">
      <div className="flex flex-col items-center gap-3 text-muted">
        <Logo className="size-9 animate-pulse text-brand-600 dark:text-brand-400" />
        <p className="text-sm">Loading your workspace…</p>
      </div>
    </div>
  );
}
