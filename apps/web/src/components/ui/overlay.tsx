/**
 * Radix-based overlays (focus trap, Esc to close, focus returns to trigger).
 */
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { AlertDialog as RAlert, Dialog as RDialog, DropdownMenu as RMenu, Popover as RPopover, Tooltip as RTooltip } from 'radix-ui';
import { Cancel01Icon, Tick02Icon } from '@hugeicons/core-free-icons';
import { useTranslation } from 'react-i18next';
import { Icon, type IconSvg } from './icon.tsx';
import { Button } from './button.tsx';
import { cn } from '../../lib/utils.ts';

const overlayClass = 'fixed inset-0 z-50 bg-[#0B0C14]/55';

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------
export const Dialog = RDialog.Root;
export const DialogTrigger = RDialog.Trigger;
export const DialogClose = RDialog.Close;

export function DialogContent({
  title,
  description,
  children,
  className,
  hideClose,
  size = 'md',
  ...props
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
  hideClose?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
} & Omit<ComponentPropsWithoutRef<typeof RDialog.Content>, 'title'>) {
  const { t } = useTranslation();
  const width = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];
  return (
    <RDialog.Portal>
      <RDialog.Overlay className={overlayClass} />
      <RDialog.Content
        {...props}
        {...(description ? {} : { 'aria-describedby': undefined })}
        className={cn(
          'fixed start-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-2xl bg-popover p-6 text-popover-foreground shadow-float dark:border dark:border-border',
          width,
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <RDialog.Title className="text-section">{title}</RDialog.Title>
            {description && <RDialog.Description className="text-body-sm text-muted-foreground">{description}</RDialog.Description>}
          </div>
          {!hideClose && (
            <RDialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t('common.close')} className="-me-2 -mt-2">
                <Icon icon={Cancel01Icon} />
              </Button>
            </RDialog.Close>
          )}
        </div>
        {children}
      </RDialog.Content>
    </RDialog.Portal>
  );
}

export function DialogFooter({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}>{children}</div>;
}

// ---------------------------------------------------------------------------
// Confirm (AlertDialog)
// ---------------------------------------------------------------------------
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel,
  destructive,
  onConfirm,
  busy,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel?: ReactNode;
  destructive?: boolean;
  onConfirm: () => void;
  busy?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <RAlert.Root open={open} onOpenChange={onOpenChange}>
      <RAlert.Portal>
        <RAlert.Overlay className={overlayClass} />
        <RAlert.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className="fixed start-1/2 top-1/2 z-50 flex w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-2xl bg-popover p-6 text-popover-foreground shadow-float dark:border dark:border-border"
        >
          <RAlert.Title className="text-section">{title}</RAlert.Title>
          {description && <RAlert.Description className="text-body-sm text-muted-foreground">{description}</RAlert.Description>}
          {children}
          <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <RAlert.Cancel asChild>
              <Button variant="outline">{cancelLabel ?? t('common.cancel')}</Button>
            </RAlert.Cancel>
            <Button
              variant={destructive ? 'destructive' : 'primary'}
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={(e) => {
                e.preventDefault();
                onConfirm();
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </RAlert.Content>
      </RAlert.Portal>
    </RAlert.Root>
  );
}

// ---------------------------------------------------------------------------
// Sheet (left drawer on phone)
// ---------------------------------------------------------------------------
export function SheetContent({
  title,
  children,
  side = 'left',
  className,
  onCloseAutoFocus,
}: {
  title: string;
  children: ReactNode;
  side?: 'left' | 'right' | 'bottom';
  className?: string;
  /** Where focus goes on close when the opener isn't a Dialog.Trigger. */
  onCloseAutoFocus?: (e: Event) => void;
}) {
  const { t } = useTranslation();
  const pos = {
    left: 'inset-y-0 start-0 h-full w-[min(20rem,calc(100vw-3rem))] rounded-e-3xl',
    right: 'inset-y-0 end-0 h-full w-[min(24rem,calc(100vw-3rem))] rounded-s-3xl',
    bottom: 'inset-x-0 bottom-0 max-h-[85dvh] w-full rounded-t-3xl',
  }[side];
  return (
    <RDialog.Portal>
      <RDialog.Overlay className={overlayClass} />
      <RDialog.Content
        aria-describedby={undefined}
        onCloseAutoFocus={onCloseAutoFocus}
        className={cn('fixed z-50 flex flex-col gap-4 overflow-y-auto bg-card p-4 text-card-foreground shadow-float dark:border dark:border-border', pos, className)}
      >
        <div className="flex items-center justify-between gap-2">
          <RDialog.Title className="text-section">{title}</RDialog.Title>
          <RDialog.Close asChild>
            <Button variant="ghost" size="icon" aria-label={t('common.close')}>
              <Icon icon={Cancel01Icon} />
            </Button>
          </RDialog.Close>
        </div>
        {children}
      </RDialog.Content>
    </RDialog.Portal>
  );
}

// ---------------------------------------------------------------------------
// Popover
// ---------------------------------------------------------------------------
export const Popover = RPopover.Root;
export const PopoverTrigger = RPopover.Trigger;
export const PopoverClose = RPopover.Close;
export const PopoverContent = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof RPopover.Content>>(
  function PopoverContent({ className, sideOffset = 8, align = 'end', ...props }, ref) {
    return (
      <RPopover.Portal>
        <RPopover.Content
          ref={ref}
          sideOffset={sideOffset}
          align={align}
          collisionPadding={12}
          className={cn(
            'z-50 w-[min(22rem,calc(100vw-1.5rem))] rounded-lg bg-popover p-4 text-popover-foreground shadow-float outline-none dark:border dark:border-border',
            className,
          )}
          {...props}
        />
      </RPopover.Portal>
    );
  },
);

// ---------------------------------------------------------------------------
// Dropdown menu
// ---------------------------------------------------------------------------
export const Menu = RMenu.Root;
export const MenuTrigger = RMenu.Trigger;
export function MenuContent({ className, align = 'end', ...props }: ComponentPropsWithoutRef<typeof RMenu.Content>) {
  return (
    <RMenu.Portal>
      <RMenu.Content
        align={align}
        sideOffset={6}
        collisionPadding={12}
        className={cn('z-50 min-w-56 rounded-lg bg-popover p-1.5 text-popover-foreground shadow-float dark:border dark:border-border', className)}
        {...props}
      />
    </RMenu.Portal>
  );
}
export function MenuItem({
  icon,
  children,
  destructive,
  className,
  ...props
}: { icon?: IconSvg; destructive?: boolean } & ComponentPropsWithoutRef<typeof RMenu.Item>) {
  return (
    <RMenu.Item
      className={cn(
        'flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-3 text-body-sm font-semibold outline-none select-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-muted',
        destructive ? 'text-destructive' : 'text-foreground',
        className,
      )}
      {...props}
    >
      {icon && <Icon icon={icon} size={18} />}
      {children}
    </RMenu.Item>
  );
}
export const MenuSeparator = () => <RMenu.Separator className="my-1 h-px bg-border" />;
export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <RMenu.Label className="px-3 py-2 text-caption text-muted-foreground">{children}</RMenu.Label>
);
export const MenuRadioGroup = RMenu.RadioGroup;
export function MenuRadioItem({ children, ...props }: ComponentPropsWithoutRef<typeof RMenu.RadioItem>) {
  return (
    <RMenu.RadioItem
      className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-3 text-body-sm font-semibold outline-none data-[highlighted]:bg-muted data-[state=checked]:text-primary"
      {...props}
    >
      {children}
      <RMenu.ItemIndicator>
        <Icon icon={Tick02Icon} size={16} />
      </RMenu.ItemIndicator>
    </RMenu.RadioItem>
  );
}

// ---------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------
export const TooltipProvider = RTooltip.Provider;
export function Tooltip({ content, children, side = 'top' }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <RTooltip.Root>
      <RTooltip.Trigger asChild>{children}</RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="z-[60] max-w-64 rounded-md bg-foreground px-3 py-2 text-caption font-semibold text-background shadow-float"
        >
          {content}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}
