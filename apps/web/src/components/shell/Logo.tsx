import { Mortarboard02Icon } from '@hugeicons/core-free-icons';
import { useTranslation } from 'react-i18next';
import { Icon } from '../ui/icon.tsx';
import { cn } from '../../lib/utils.ts';

/** Brand mark (decision 3): Hugeicons Mortarboard02Icon on a primary square. */
export function LogoMark({ size = 32 }: { size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground"
    >
      <Icon icon={Mortarboard02Icon} size={Math.round(size * 0.625)} strokeWidth={2} />
    </span>
  );
}

export function Logo({ className, hideText }: { className?: string; hideText?: boolean }) {
  const { t } = useTranslation();
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      <span className={cn('text-[1.0625rem] font-extrabold tracking-[-0.01em]', hideText && 'sr-only')}>{t('common.appName')}</span>
    </span>
  );
}
