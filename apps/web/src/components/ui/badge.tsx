import type { Role } from '@paysora/shared';

import { cn } from '@/lib/cn';

/**
 * Role colours carry meaning: the two roles that can touch money or team
 * membership are the ones that stand out.
 */
const ROLE_STYLES: Record<Role, string> = {
  OWNER: 'bg-brand-100 text-brand-800 dark:bg-brand-900/60 dark:text-brand-200',
  ADMIN: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200',
  ACCOUNTANT: 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200',
  STAFF: 'bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-200',
  VIEWER: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
};

export function RoleBadge({ role }: { role: Role }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
        ROLE_STYLES[role],
      )}
    >
      {role.charAt(0) + role.slice(1).toLowerCase()}
    </span>
  );
}

export function Pill({ children, className }: { children: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
        className,
      )}
    >
      {children}
    </span>
  );
}
