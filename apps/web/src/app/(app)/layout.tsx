'use client';

import type { Permission } from '@paysora/shared';
import { can } from '@paysora/shared';
import { FileText, LayoutDashboard, LogOut, Menu, Settings, Users, Wallet, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';

import { Logo, Wordmark } from '@/components/brand';
import { ThemeToggle } from '@/components/theme-toggle';
import { WorkspaceSwitcher } from '@/components/workspace-switcher';
import { authClient, useSession } from '@/lib/auth-client';
import { cn } from '@/lib/cn';
import { useActiveBusiness, useBusinesses } from '@/lib/queries';

/**
 * The signed-in shell: workspace switcher, navigation, and the sign-out
 * control.
 *
 * Navigation items declare the permission they need and are hidden from roles
 * that do not have it — using the same matrix the API enforces with. The menu
 * is a convenience, never the gate: a viewer who types /team by hand still
 * gets a 403 from the API, and this page says so rather than pretending.
 */

/**
 * A discriminated union, so a "coming soon" entry cannot accidentally be given
 * a route that does not exist. Next's typed routes would reject it anyway, but
 * only at the Link, which is further from the mistake.
 */
type NavItem = { label: string; Icon: typeof LayoutDashboard; permission?: Permission } & (
  { kind: 'link'; href: '/dashboard' | '/team' | '/settings' } | { kind: 'soon' }
);

const NAV: NavItem[] = [
  { kind: 'link', href: '/dashboard', label: 'Overview', Icon: LayoutDashboard },
  { kind: 'soon', label: 'Invoices', Icon: FileText, permission: 'invoice:view' },
  { kind: 'soon', label: 'Payments', Icon: Wallet, permission: 'invoice:view' },
  { kind: 'link', href: '/team', label: 'Team', Icon: Users, permission: 'team:manage' },
  {
    kind: 'link',
    href: '/settings',
    label: 'Settings',
    Icon: Settings,
    permission: 'settings:manage',
  },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  const { data: session, isPending } = useSession();
  const { data: businesses } = useBusinesses();
  const { data: active } = useActiveBusiness();

  // Signing out in another tab, or a session expiring, must not leave someone
  // looking at a shell full of empty panels.
  useEffect(() => {
    if (!isPending && !session?.user) router.replace('/sign-in');
  }, [isPending, session, router]);

  // A workspace is required to be anywhere in here.
  useEffect(() => {
    if (businesses !== undefined && businesses.length === 0) router.replace('/onboarding');
  }, [businesses, router]);

  // Close the mobile menu when the route changes.
  useEffect(() => setMenuOpen(false), [pathname]);

  if (isPending || !session?.user) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Logo className="size-9 animate-pulse text-brand-600 dark:text-brand-400" />
      </div>
    );
  }

  const role = active?.role;
  const visible = NAV.filter(
    (item) => item.permission === undefined || (role !== undefined && can(role, item.permission)),
  );

  const navLinks = (
    <nav className="space-y-0.5">
      {visible.map((item) => {
        const { label, Icon } = item;

        if (item.kind === 'soon') {
          return (
            <span
              key={label}
              aria-disabled
              className="flex cursor-not-allowed items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted opacity-60"
            >
              <Icon className="size-4" aria-hidden />
              {label}
              <span className="ml-auto text-[10px] uppercase tracking-wide">soon</span>
            </span>
          );
        }

        const isActive = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors',
              isActive
                ? 'bg-brand-50 font-medium text-brand-800 dark:bg-brand-900/40 dark:text-brand-200'
                : 'text-muted hover:surface-sunken hover:text-strong',
            )}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );

  const signOutButton = (
    <button
      type="button"
      onClick={() => {
        void authClient.signOut().then(() => router.replace('/sign-in'));
      }}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted hover:surface-sunken hover:text-strong"
    >
      <LogOut className="size-4" aria-hidden />
      Sign out
    </button>
  );

  return (
    <div className="min-h-dvh">
      {/* Mobile bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-subtle surface px-4 py-3 lg:hidden">
        <Wordmark />
        <button
          type="button"
          onClick={() => setMenuOpen((value) => !value)}
          aria-expanded={menuOpen}
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          className="rounded-lg p-2 text-muted hover:surface-sunken hover:text-strong"
        >
          {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </header>

      {menuOpen ? (
        <div className="border-b border-subtle surface px-4 py-4 lg:hidden">
          <WorkspaceSwitcher />
          <div className="mt-4">{navLinks}</div>
          <div className="mt-4 flex items-center justify-between gap-3 border-t border-subtle pt-4">
            <ThemeToggle />
          </div>
          <div className="mt-2">{signOutButton}</div>
        </div>
      ) : null}

      <div className="lg:flex">
        {/* Desktop sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-subtle surface lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
          <div className="px-4 py-4">
            <Wordmark />
          </div>
          <div className="px-3">
            <WorkspaceSwitcher />
          </div>
          <div className="mt-4 flex-1 px-3">{navLinks}</div>
          <div className="space-y-3 border-t border-subtle px-3 py-3">
            <div className="truncate px-2.5 text-xs text-muted" title={session.user.email}>
              {session.user.email}
            </div>
            {signOutButton}
            <ThemeToggle />
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-5xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
