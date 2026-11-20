import type { ReactNode } from 'react';

import { Wordmark } from '@/components/brand';
import { ThemeToggle } from '@/components/theme-toggle';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <Wordmark />
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-start justify-center px-4 pb-10 sm:items-center sm:pb-16">
        <div className="w-full max-w-sm">{children}</div>
      </main>

      <footer className="px-4 pb-6 text-center text-xs text-muted sm:px-6">
        Paysora never holds your money. Payments go straight into your own account.
      </footer>
    </div>
  );
}
