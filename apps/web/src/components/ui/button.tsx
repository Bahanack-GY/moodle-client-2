import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Slot } from 'radix-ui';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils.ts';

/** Spec §5 global conventions: all buttons rounded-full, min 44px. */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap select-none transition-colors disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary-hover',
        secondary: 'bg-primary-subtle text-primary-subtle-foreground hover:bg-primary-subtle/70',
        outline: 'border border-border-strong bg-transparent text-foreground hover:bg-muted',
        ghost: 'bg-transparent text-foreground hover:bg-muted',
        destructive: 'bg-destructive text-destructive-foreground hover:opacity-90',
        'outline-destructive': 'border border-destructive bg-transparent text-destructive hover:bg-destructive-subtle',
        card: 'bg-card text-primary hover:bg-primary-subtle',
        link: 'h-auto min-h-0 rounded-md px-0 text-primary underline-offset-4 hover:underline',
      },
      size: {
        sm: 'min-h-11 px-4 text-body-sm',
        md: 'min-h-11 px-5 text-body-sm',
        lg: 'min-h-[3.375rem] px-6 text-subsection font-bold',
        icon: 'size-11 shrink-0 p-0',
        'icon-lg': 'size-[2.875rem] shrink-0 p-0',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, asChild, type, ...props },
  ref,
) {
  const Comp = asChild ? Slot.Root : 'button';
  return (
    <Comp
      ref={ref}
      className={cn(buttonVariants({ variant, size }), variant === 'link' && 'min-h-0', className)}
      {...(asChild ? {} : { type: type ?? 'button' })}
      {...props}
    />
  );
});
