import { cn } from '@/lib/cn';

/**
 * The mark: a banknote with a tick. Inline SVG rather than an image file so it
 * inherits the current colour and stays sharp at every size.
 */
export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn('size-7', className)}
      role="img"
      aria-label="Paysora"
      fill="none"
    >
      <rect x="2" y="7" width="28" height="18" rx="4" fill="currentColor" opacity="0.14" />
      <rect
        x="2.9"
        y="7.9"
        width="26.2"
        height="16.2"
        rx="3.1"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M10.5 16.4l3.4 3.4 7.6-7.6"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-2 text-brand-700 dark:text-brand-300', className)}>
      <Logo />
      <span className="text-lg font-semibold tracking-tight text-strong">Paysora</span>
    </span>
  );
}
