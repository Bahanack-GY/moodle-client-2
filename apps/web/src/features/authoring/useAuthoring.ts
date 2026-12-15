/**
 * Teacher authoring (ADR-011): when the actions can run, and what to refresh
 * after a change. Online only, on the web and on the desktop alike.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { qk, useAuthoringStatus } from '../../api/queries.ts';
import { getRuntime } from '../../runtime.ts';
import { useSync } from '../../sync/SyncProvider.tsx';

/** null when authoring can be used now; otherwise the reason, shown on the disabled controls. */
export function useAuthoringBlock(canEdit: boolean): string | null {
  const { t } = useTranslation();
  const { online } = useSync();
  const status = useAuthoringStatus(canEdit && online);
  if (!online) return t('common.unavailableOffline');
  if (status.data && !status.data.available) return t('authoring.pluginMissing');
  return null;
}

/** After a change: the course (and what hangs off it) and, on the desktop, the sync state. */
export function useAfterAuthoring() {
  const qc = useQueryClient();
  return (courseId: string) => {
    // Assignments (ADR-015): the lists, the grading queue and the due dates in the
    // calendar refresh in the background (the caller doesn't wait for them).
    void qc.invalidateQueries({ queryKey: qk.assignmentsAll });
    void qc.invalidateQueries({ queryKey: qk.gradingAll });
    void qc.invalidateQueries({ queryKey: qk.eventsAll });
    return Promise.all([
      qc.invalidateQueries({ queryKey: qk.course(courseId) }),
      qc.invalidateQueries({ queryKey: qk.courses, exact: true }),
      qc.invalidateQueries({ queryKey: qk.filesAll }),
      qc.invalidateQueries({ queryKey: qk.quizzesAll }),
      getRuntime().client === 'desktop' ? qc.invalidateQueries({ queryKey: qk.sync }) : Promise.resolve(),
    ]);
  };
}
