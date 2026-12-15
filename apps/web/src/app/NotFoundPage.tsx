import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Search01Icon } from '@hugeicons/core-free-icons';
import { EmptyState } from '../components/ui/states.tsx';
import { Panel } from '../components/ui/misc.tsx';
import { buttonVariants } from '../components/ui/button.tsx';
import { usePageTitle } from '../components/shell/page-title.tsx';

export function NotFoundPage() {
  const { t } = useTranslation();
  usePageTitle(t('common.notFoundTitle'));
  return (
    <Panel>
      <EmptyState
        icon={Search01Icon}
        title={t('common.notFoundTitle')}
        body={t('common.notFoundBody')}
        action={
          <Link to="/" className={buttonVariants({ variant: 'primary' })}>
            {t('common.goHome')}
          </Link>
        }
      />
    </Panel>
  );
}
