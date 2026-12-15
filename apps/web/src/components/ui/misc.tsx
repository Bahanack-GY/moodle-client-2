import { type ReactNode } from 'react';
import { RadioGroup, Switch as RSwitch, Tabs as RTabs } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { Icon, type IconSvg } from './icon.tsx';
import { cn, initials, tintFor, TINT_CLASSES } from '../../lib/utils.ts';

// ---------------------------------------------------------------------------
// Panel / page header
// ---------------------------------------------------------------------------
export function Panel({ children, className, as: As = 'section', ...rest }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article' | 'aside' } & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={cn('rounded-3xl bg-card p-5 text-card-foreground sm:p-6 dark:border dark:border-border', className)} {...rest}>
      {children}
    </As>
  );
}

export function PanelHeader({ title, action, id, level = 2 }: { title: ReactNode; action?: ReactNode; id?: string; level?: 2 | 3 }) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <H id={id} className="text-section">
        {title}
      </H>
      {action}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, children }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-title">{title}</h1>
          {subtitle && <p className="text-body-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chips & badges (colour + icon + text, never colour alone)
// ---------------------------------------------------------------------------
export type ChipTone = 'neutral' | 'primary' | 'success' | 'warning' | 'destructive' | 'info' | 'offline' | 'card';
const TONES: Record<ChipTone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  primary: 'bg-primary-subtle text-primary-subtle-foreground',
  success: 'bg-success-subtle text-success-subtle-foreground',
  warning: 'bg-warning-subtle text-warning-subtle-foreground',
  destructive: 'bg-destructive-subtle text-destructive-subtle-foreground',
  info: 'bg-info-subtle text-info-subtle-foreground',
  offline: 'bg-offline-subtle text-offline',
  card: 'bg-card text-foreground',
};

export function Chip({ tone = 'neutral', icon, children, className, ...rest }: { tone?: ChipTone; icon?: IconSvg; children: ReactNode; className?: string } & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-micro font-bold whitespace-nowrap', TONES[tone], className)} {...rest}>
      {icon && <Icon icon={icon} size={16} className="shrink-0" />}
      <span className="truncate">{children}</span>
    </span>
  );
}

/** Count badge. `inverted` for use on the active (primary) nav item. */
export function CountBadge({ count, inverted, className, visible }: { count: number; inverted?: boolean; className?: string; /** Part of the parent's accessible name. */ visible?: boolean }) {
  return (
    <span
      aria-hidden={visible ? undefined : true}
      className={cn(
        'inline-flex min-w-6 items-center justify-center rounded-full px-2 py-0.5 text-micro font-bold tabular-nums',
        inverted ? 'bg-primary-foreground text-primary' : 'bg-primary text-primary-foreground',
        className,
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Avatar (initials, tint by hash)
// ---------------------------------------------------------------------------
export function Avatar({ name, size = 40, className, tint }: { name: string; size?: number; className?: string; tint?: keyof typeof TINT_CLASSES }) {
  const tc = TINT_CLASSES[tint ?? tintFor(name)];
  return (
    <span
      aria-hidden="true"
      data-initials={initials(name)}
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.36)) }}
      // Initials are drawn with CSS generated content: purely decorative, so
      // they never compete with the real name in accessible names (WCAG 2.5.3).
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-extrabold select-none before:content-[attr(data-initials)]',
        tc.bg,
        tc.text,
        className,
      )}
    />
  );
}

// ---------------------------------------------------------------------------
// Progress bar & meter (solid fills, no gradients)
// ---------------------------------------------------------------------------
export function ProgressBar({
  value,
  label,
  className,
  trackClassName = 'bg-muted',
  fillClassName = 'bg-primary',
  height = 8,
}: {
  value: number;
  label: string;
  className?: string;
  trackClassName?: string;
  fillClassName?: string;
  height?: number;
}) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={v}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('w-full overflow-hidden rounded-full', trackClassName, className)}
      style={{ height }}
    >
      <div className={cn('h-full rounded-full', fillClassName)} style={{ width: `${v}%` }} />
    </div>
  );
}

export function Meter({ value, max, label, valueText, className }: { value: number; max: number; label: string; valueText: string; className?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={Math.round(max)}
      aria-valuetext={valueText}
      className={cn('h-2.5 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Skeleton (opacity pulse only)
// ---------------------------------------------------------------------------
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse-soft rounded-xl bg-muted motion-reduce:animate-none', className)} />;
}

// ---------------------------------------------------------------------------
// Switch
// ---------------------------------------------------------------------------
export function Switch({ label, description, checked, onCheckedChange, disabled, id }: { label: ReactNode; description?: ReactNode; checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; id: string }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4">
      <div className="flex flex-col">
        <label htmlFor={id} className="text-body-sm font-semibold">
          {label}
        </label>
        {description && <span className="text-caption text-muted-foreground">{description}</span>}
      </div>
      <RSwitch.Root
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        className="relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border border-border-strong bg-muted transition-colors disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary"
      >
        <RSwitch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-border-strong transition-transform data-[state=checked]:translate-x-[1.375rem] data-[state=checked]:bg-primary-foreground" />
      </RSwitch.Root>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Segmented control (radiogroup; arrow keys move)
// ---------------------------------------------------------------------------
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; icon?: IconSvg; ariaLabel?: string }[];
  className?: string;
}) {
  return (
    <RadioGroup.Root
      aria-label={label}
      value={value}
      onValueChange={(v) => onChange(v as T)}
      orientation="horizontal"
      className={cn('inline-flex min-h-11 items-center gap-1 rounded-full bg-muted p-1', className)}
    >
      {options.map((o) => (
        <RadioGroup.Item
          key={o.value}
          value={o.value}
          aria-label={o.ariaLabel}
          className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-body-sm font-semibold whitespace-nowrap text-muted-foreground hover:text-foreground data-[state=checked]:bg-card data-[state=checked]:text-foreground data-[state=checked]:shadow-sm dark:data-[state=checked]:bg-primary-subtle dark:data-[state=checked]:text-primary-subtle-foreground"
        >
          {o.icon && <Icon icon={o.icon} size={18} />}
          {o.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}

// ---------------------------------------------------------------------------
// Tabs (44px, 2px primary underline)
// ---------------------------------------------------------------------------
export const Tabs = RTabs.Root;
export const TabsContent = RTabs.Content;
export function TabsList({ label, tabs }: { label: string; tabs: { value: string; label: ReactNode }[] }) {
  return (
    // The bottom rule is an inset shadow, not a border the triggers overlap with
    // -mb-px: that 1px overflow gave the strip a vertical scrollbar. Still
    // scrolls sideways on narrow screens (touch/trackpad; arrows move focus),
    // without a visible scrollbar.
    <RTabs.List
      aria-label={label}
      className="flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-border)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((tb) => (
        <RTabs.Trigger
          key={tb.value}
          value={tb.value}
          className="inline-flex shrink-0 min-h-11 items-center border-b-2 border-transparent px-4 text-body-sm font-semibold whitespace-nowrap text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground"
        >
          {tb.label}
        </RTabs.Trigger>
      ))}
    </RTabs.List>
  );
}

/** Visually hidden text for screen readers. */
export function SrOnly({ children }: { children: ReactNode }) {
  return <span className="sr-only">{children}</span>;
}

export function useTr() {
  return useTranslation().t;
}
