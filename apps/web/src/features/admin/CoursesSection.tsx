import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { AdminCourseDto } from '@mc/types';
import { Add01Icon, Book02Icon, CheckmarkCircle02Icon, Key01Icon, UserMultiple02Icon, ViewOffSlashIcon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Icon } from '../../components/ui/icon.tsx';
import { Button, buttonVariants } from '../../components/ui/button.tsx';
import { Chip, Panel, Skeleton } from '../../components/ui/misc.tsx';
import { EmptyState, ErrorPanel } from '../../components/ui/states.tsx';
import { formatMediumDate } from '../../lib/format.ts';
import { SuperOnlyNote, TableRegion, tdClass, thClass, useAdminRole, useNoteId } from './shared.tsx';
import { CreateCourseDialog } from './CreateCourseDialog.tsx';
import { CourseMembersSheet } from './CourseMembersSheet.tsx';

export function CoursesSection() {
  const { t } = useTranslation();
  const { isSuper } = useAdminRole();
  const noteId = useNoteId();
  // `?create=1` (dashboard shortcut "Créer un cours") opens the dialog.
  const [params, setParams] = useSearchParams();
  const [createOpen, setCreateOpenState] = useState(() => params.get('create') === '1');
  const setCreateOpen = (o: boolean) => {
    setCreateOpenState(o);
    if (!o && params.has('create')) {
      params.delete('create');
      setParams(params, { replace: true });
    }
  };
  const [managing, setManaging] = useState<AdminCourseDto | null>(null);
  const config = useQuery({ queryKey: qk.admin('config'), queryFn: endpoints.admin.config });
  const tokenSet = config.data?.serverTokenSet ?? false;
  const q = useQuery({ queryKey: qk.admin('courses'), queryFn: endpoints.admin.courses, enabled: tokenSet });

  if (config.isPending || (tokenSet && q.isPending)) {
    return (
      <Panel aria-busy="true">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="mb-2 h-11" />
        ))}
      </Panel>
    );
  }
  if (config.isError) return <ErrorPanel error={config.error} onRetry={() => void config.refetch()} />;
  if (!tokenSet) {
    return (
      <Panel>
        <EmptyState
          icon={Key01Icon}
          title={t('admin.courses.tokenMissingTitle')}
          body={t('admin.courses.tokenMissingBody')}
          action={
            <Link to="/admin/config" className={buttonVariants({ variant: 'primary' })}>
              {t('admin.courses.configure')}
            </Link>
          }
        />
      </Panel>
    );
  }
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;
  const rows = q.data ?? [];

  const createButton = (
    <Button
      variant="primary"
      aria-disabled={!isSuper || undefined}
      aria-describedby={!isSuper ? noteId : undefined}
      onClick={() => isSuper && setCreateOpen(true)}
    >
      <Icon icon={Add01Icon} size={18} />
      {t('admin.courses.create')}
    </Button>
  );

  return (
    <Panel className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="max-w-prose text-body-sm text-muted-foreground">{t('admin.courses.intro')}</p>
        <div className="sm:ms-auto">{createButton}</div>
      </div>
      {!isSuper && <SuperOnlyNote id={noteId} />}
      {rows.length === 0 ? (
        <EmptyState icon={Book02Icon} title={t('admin.courses.empty')} />
      ) : (
        <TableRegion label={t('admin.courses.caption')}>
          <table className="w-full min-w-[48rem] border-collapse">
            <caption className="sr-only">{t('admin.courses.caption')}</caption>
            <thead>
              <tr>
                <th scope="col" className={thClass}>{t('admin.courses.name')}</th>
                <th scope="col" className={thClass}>{t('admin.courses.shortname')}</th>
                <th scope="col" className={thClass}>{t('admin.courses.teachers')}</th>
                <th scope="col" className={`${thClass} text-end`}>{t('admin.courses.students')}</th>
                <th scope="col" className={thClass}>{t('admin.courses.visibility')}</th>
                <th scope="col" className={thClass}>{t('admin.courses.start')}</th>
                <th scope="col" className={thClass}>
                  <span className="sr-only">{t('admin.courses.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.moodleId}>
                  <th scope="row" className={`${tdClass} text-start font-semibold`}>{c.fullname}</th>
                  <td className={tdClass}>{c.shortname}</td>
                  <td className={tdClass}>
                    {c.teachers?.length ? (
                      <span title={c.teachers.length > 3 ? c.teachers.join(', ') : undefined}>
                        {c.teachers.slice(0, 3).join(', ')}
                        {c.teachers.length > 3 && (
                          <span className="whitespace-nowrap text-muted-foreground"> {t('admin.courses.moreTeachers', { count: c.teachers.length - 3 })}</span>
                        )}
                      </span>
                    ) : (
                      <Chip tone="warning">{t('admin.courses.noTeacher')}</Chip>
                    )}
                  </td>
                  <td className={`${tdClass} text-end tabular-nums`}>{c.studentCount ?? '—'}</td>
                  <td className={tdClass}>
                    {c.visible ? (
                      <Chip tone="success" icon={CheckmarkCircle02Icon}>{t('admin.courses.visible')}</Chip>
                    ) : (
                      <Chip tone="neutral" icon={ViewOffSlashIcon}>{t('admin.courses.hidden')}</Chip>
                    )}
                  </td>
                  <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{c.startDate ? formatMediumDate(c.startDate) : '—'}</td>
                  <td className={`${tdClass} text-end`}>
                    <Button variant="outline" size="sm" onClick={() => setManaging(c)} aria-label={t(isSuper ? 'admin.courses.manageFor' : 'admin.courses.membersFor', { name: c.fullname })}>
                      <Icon icon={UserMultiple02Icon} size={16} />
                      {isSuper ? t('admin.courses.manage') : t('admin.courses.members')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
      {isSuper && <CreateCourseDialog open={createOpen} onOpenChange={setCreateOpen} />}
      <CourseMembersSheet course={managing} onOpenChange={(o) => !o && setManaging(null)} />
    </Panel>
  );
}
