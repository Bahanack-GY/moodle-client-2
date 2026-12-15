import { HugeiconsIcon, type HugeiconsIconProps } from '@hugeicons/react';
import { Loading03Icon } from '@hugeicons/core-free-icons';
import { cn } from '../../lib/utils.ts';

/**
 * Single Hugeicons wrapper (spec §8) so size/stroke stay consistent.
 * Decorative by default: pass `aria-label` + `aria-hidden={false}` for meaning.
 */
export function Icon({ size = 20, strokeWidth = 1.75, ...props }: HugeiconsIconProps) {
  return (
    <HugeiconsIcon
      aria-hidden="true"
      focusable="false"
      size={size}
      strokeWidth={strokeWidth}
      color="currentColor"
      {...props}
    />
  );
}

export type IconSvg = HugeiconsIconProps['icon'];

/** Spinning loader; static under reduced motion (the label carries meaning). */
export function Spinner({ size = 20, className }: { size?: number; className?: string }) {
  return <Icon icon={Loading03Icon} size={size} className={cn('animate-spin motion-reduce:animate-none', className)} />;
}
