import { useTranslation } from 'react-i18next';
import { useSync } from '../../sync/SyncProvider.tsx';
import { OfflineBanner } from '../../components/ui/states.tsx';
import { formatShortDate, formatTime } from '../../lib/format.ts';

/** "Notes enregistrées le 12/12 à 14:05." while offline (spec §5.7). */
export function GradesOfflineBanner() {
  const { t } = useTranslation();
  const { state } = useSync();
  if (state.phase !== 'offline') return null;
  const at = state.lastSyncedAt;
  return (
    <OfflineBanner>{at ? t('grades.savedAt', { date: formatShortDate(at), time: formatTime(at) }) : t('common.offlineBannerNoDate')}</OfflineBanner>
  );
}
