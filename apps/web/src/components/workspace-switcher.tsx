'use client';

import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { RoleBadge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { useActiveBusiness, useBusinesses, useSwitchBusiness } from '@/lib/queries';

/** The first letters of a business name, for the square avatar. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).slice(0, 2);
  return words.map((word) => word.charAt(0).toUpperCase()).join('') || '?';
}

export function WorkspaceSwitcher() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);

  const { data: businesses } = useBusinesses();
  const { data: active } = useActiveBusiness();
  const switchBusiness = useSwitchBusiness();

  // Close on a click elsewhere or on Escape — the two things people try.
  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const current = active ?? null;
  const list = businesses ?? [];

  return (
    <div ref={container} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-lg border border-subtle surface px-2.5 py-2 text-left hover:surface-sunken"
      >
        <span
          aria-hidden
          className="grid size-8 shrink-0 place-items-center rounded-md bg-brand-600 text-xs font-semibold text-white"
        >
          {current === null ? '–' : initials(current.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-strong">
            {current?.name ?? 'No workspace selected'}
          </span>
          <span className="block truncate text-xs text-muted">
            {current === null ? 'Choose one' : current.role.toLowerCase()}
          </span>
        </span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted" aria-hidden />
      </button>

      {open ? (
        <div
          role="listbox"
          className="absolute left-0 right-0 z-20 mt-1 overflow-hidden rounded-lg border border-subtle surface-raised shadow-lg"
        >
          <ul className="max-h-64 overflow-y-auto py-1">
            {list.map((business) => {
              const isCurrent = business.id === current?.id;
              return (
                <li key={business.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isCurrent}
                    disabled={switchBusiness.isPending}
                    onClick={() => {
                      setOpen(false);
                      if (isCurrent) return;
                      switchBusiness.mutate(business.id, {
                        onSuccess: () => toast.success(`Switched to ${business.name}`),
                        onError: (error: Error) => toast.error(error.message),
                      });
                    }}
                    className={cn(
                      'flex w-full items-center gap-2.5 px-2.5 py-2 text-left hover:surface-sunken disabled:opacity-60',
                      isCurrent && 'surface-sunken',
                    )}
                  >
                    <span
                      aria-hidden
                      className="grid size-7 shrink-0 place-items-center rounded-md bg-brand-600/90 text-[10px] font-semibold text-white"
                    >
                      {initials(business.name)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm text-strong">
                      {business.name}
                    </span>
                    <RoleBadge role={business.role} />
                    {isCurrent ? (
                      <Check className="size-4 text-brand-600 dark:text-brand-400" aria-hidden />
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="border-t border-subtle">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                router.push('/onboarding');
              }}
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm font-medium text-brand-700 hover:surface-sunken dark:text-brand-300"
            >
              <Plus className="size-4" aria-hidden />
              New workspace
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
