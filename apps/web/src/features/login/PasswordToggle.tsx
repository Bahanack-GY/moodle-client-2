import { useTranslation } from 'react-i18next';
import { ViewIcon, ViewOffSlashIcon } from '@hugeicons/core-free-icons';
import { Icon } from '../../components/ui/icon.tsx';

/** 44px show/hide button inside a password field (spec §7.3). */
export function PasswordToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={shown}
      aria-label={shown ? t('auth.login.hidePassword') : t('auth.login.showPassword')}
      className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      <Icon icon={shown ? ViewOffSlashIcon : ViewIcon} />
    </button>
  );
}
