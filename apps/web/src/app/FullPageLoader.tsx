import { useTranslation } from 'react-i18next';
import { LogoMark } from '../components/shell/Logo.tsx';
import { Spinner } from '../components/ui/icon.tsx';

export function FullPageLoader() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background" role="status">
      <LogoMark size={48} />
      <span className="inline-flex items-center gap-2 text-body-sm text-muted-foreground">
        <Spinner size={18} />
        {t('common.loading')}
      </span>
    </div>
  );
}
