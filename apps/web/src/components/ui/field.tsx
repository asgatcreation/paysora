import type { ComponentPropsWithRef, ReactNode } from 'react';

import { cn } from '@/lib/cn';

const CONTROL = cn(
  'w-full rounded-lg border border-subtle surface px-3 py-2 text-sm text-strong',
  'placeholder:text-muted/70 disabled:cursor-not-allowed disabled:opacity-60',
);

export interface FieldProps {
  label: string;
  htmlFor: string;
  /** A validation message from the API or the shared schema. */
  error?: string | undefined;
  hint?: string | undefined;
  children: ReactNode;
}

/**
 * A labelled form control with its error wired to it by aria-describedby, so
 * a screen reader announces the problem rather than only showing it in red.
 */
export function Field({ label, htmlFor, error, hint, children }: FieldProps) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-strong">
        {label}
      </label>
      {children}
      {hint !== undefined && error === undefined ? (
        <p id={`${htmlFor}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {error !== undefined ? (
        <p
          id={`${htmlFor}-error`}
          role="alert"
          className="text-xs font-medium text-red-600 dark:text-red-400"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

// React 19 passes `ref` as an ordinary prop, so no forwardRef wrapper here.
export function Input({ className, ...props }: ComponentPropsWithRef<'input'>) {
  return <input className={cn(CONTROL, className)} {...props} />;
}

export function Select({ className, children, ...props }: ComponentPropsWithRef<'select'>) {
  return (
    <select className={cn(CONTROL, 'pr-8', className)} {...props}>
      {children}
    </select>
  );
}

export function Textarea({ className, ...props }: ComponentPropsWithRef<'textarea'>) {
  return <textarea className={cn(CONTROL, 'min-h-20 resize-y', className)} {...props} />;
}
