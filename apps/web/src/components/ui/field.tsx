import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { AlertCircleIcon, ArrowDown01Icon } from '@hugeicons/core-free-icons';
import { Icon } from './icon.tsx';
import { cn } from '../../lib/utils.ts';

export const inputClass =
  'w-full min-h-11 rounded-full border border-border-strong bg-input px-5 text-body text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 read-only:cursor-default aria-[invalid=true]:border-destructive';

export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-caption font-medium text-destructive">
      <Icon icon={AlertCircleIcon} size={16} className="mt-px shrink-0" />
      <span>{children}</span>
    </p>
  );
}

interface FieldProps {
  label: ReactNode;
  error?: string | null;
  description?: ReactNode;
  /** Trailing adornment inside the input (icon or 44px button). */
  trailing?: ReactNode;
  /** Visually hide the label (still announced). */
  hideLabel?: boolean;
  inputSize?: 'md' | 'lg';
  containerClassName?: string;
}

export const TextField = forwardRef<HTMLInputElement, FieldProps & InputHTMLAttributes<HTMLInputElement>>(function TextField(
  { label, error, description, trailing, hideLabel, inputSize = 'md', id, className, containerClassName, ...props },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errId = `${inputId}-error`;
  const descId = `${inputId}-desc`;
  const describedBy = [error ? errId : null, description ? descId : null, props['aria-describedby']].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', containerClassName)}>
      <label htmlFor={inputId} className={cn('text-caption font-semibold text-foreground', hideLabel && 'sr-only')}>
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          {...props}
          aria-describedby={describedBy}
          className={cn(inputClass, inputSize === 'lg' && 'min-h-[3.25rem]', trailing ? 'pe-14' : '', className)}
        />
        {trailing && <div className="absolute inset-y-0 end-1 flex items-center">{trailing}</div>}
      </div>
      {description && (
        <div id={descId} className="text-caption text-muted-foreground">
          {description}
        </div>
      )}
      {error && <FieldError id={errId}>{error}</FieldError>}
    </div>
  );
});

export const TextArea = forwardRef<
  HTMLTextAreaElement,
  Omit<FieldProps, 'trailing' | 'inputSize'> & TextareaHTMLAttributes<HTMLTextAreaElement>
>(function TextArea({ label, error, description, hideLabel, id, className, containerClassName, ...props }, ref) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errId = `${inputId}-error`;
  const descId = `${inputId}-desc`;
  const describedBy = [error ? errId : null, description ? descId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', containerClassName)}>
      <label htmlFor={inputId} className={cn('text-caption font-semibold text-foreground', hideLabel && 'sr-only')}>
        {label}
      </label>
      <textarea
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
        className={cn(
          'min-h-32 w-full rounded-xl border border-border-strong bg-input px-4 py-3 text-body text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-[invalid=true]:border-destructive',
          className,
        )}
      />
      {description && (
        <div id={descId} className="text-caption text-muted-foreground">
          {description}
        </div>
      )}
      {error && <FieldError id={errId}>{error}</FieldError>}
    </div>
  );
});

/** Native <select>, styled. Accessible by default on every platform. */
export const SelectField = forwardRef<
  HTMLSelectElement,
  { label: ReactNode; hideLabel?: boolean; leading?: ReactNode; containerClassName?: string } & React.SelectHTMLAttributes<HTMLSelectElement>
>(function SelectField({ label, hideLabel, leading, id, className, containerClassName, children, ...props }, ref) {
  const autoId = useId();
  const selectId = id ?? autoId;
  return (
    <div className={cn('flex flex-col gap-1.5', containerClassName)}>
      <label htmlFor={selectId} className={cn('text-caption font-semibold text-foreground', hideLabel && 'sr-only')}>
        {label}
      </label>
      <div className="relative">
        {leading && <span className="pointer-events-none absolute inset-y-0 start-4 flex items-center text-muted-foreground">{leading}</span>}
        <select
          ref={ref}
          id={selectId}
          {...props}
          className={cn(
            'min-h-11 w-full appearance-none rounded-full border border-border-strong bg-input pe-11 text-body-sm font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
            leading ? 'ps-11' : 'ps-5',
            className,
          )}
        >
          {children}
        </select>
        <span className="pointer-events-none absolute inset-y-0 end-4 flex items-center text-muted-foreground">
          <Icon icon={ArrowDown01Icon} size={18} />
        </span>
      </div>
    </div>
  );
});

export function Checkbox({
  label,
  className,
  ...props
}: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <label className={cn('inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-body-sm text-foreground', className)}>
      <input type="checkbox" className="size-[1.125rem] shrink-0 cursor-pointer rounded border-border-strong" {...props} />
      <span>{label}</span>
    </label>
  );
}
