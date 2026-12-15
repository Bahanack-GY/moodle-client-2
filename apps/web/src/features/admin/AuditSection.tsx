import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Note01Icon, Search01Icon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Icon } from '../../components/ui/icon.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SelectField, TextField } from '../../components/ui/field.tsx';
import { Panel, Skeleton } from '../../components/ui/misc.tsx';
import { EmptyState, ErrorPanel } from '../../components/ui/states.tsx';
import { TableRegion, dateTime, tdClass, thClass } from './shared.tsx';
import fr from '../../i18n/fr/admin.ts';

const PAGE = 50;
type ActionKey = keyof typeof fr.audit.actions;
const KNOWN = new Set(Object.keys(fr.audit.actions));

/** "auth.login" -> "auth_login" (i18n key); unknown actions show the raw code. */
export function useActionLabel() {
  const { t } = useTranslation();
  return (action: string) => {
    const key = action.replace(/[.\-]/g, '_');
    return KNOWN.has(key) ? t(`admin.audit.actions.${key as ActionKey}`) : action;
  };
}

export function AuditSection() {
  const { t } = useTranslation();
  const label = useActionLabel();
  const q = useQuery({ queryKey: qk.admin('audit'), queryFn: endpoints.admin.audit });
  const [actor, setActor] = useState('');
  const [action, setAction] = useState('all');
  const [limit, setLimit] = useState(PAGE);

  const all = useMemo(() => [...(q.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [q.data]);
  const actions = useMemo(() => [...new Set(all.map((e) => e.action))].sort(), [all]);
  const rows = useMemo(() => {
    const s = actor.trim().toLowerCase();
    return all.filter((e) => (action === 'all' || e.action === action) && (!s || (e.actor ?? '').toLowerCase().includes(s)));
  }, [all, actor, action]);

  if (q.isPending) {
    return (
      <Panel aria-busy="true">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="mb-2 h-11" />
        ))}
      </Panel>
    );
  }
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;

  const shown = rows.slice(0, limit);
  return (
    <Panel className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label={t('admin.audit.filterActor')}
          type="search"
          placeholder={t('admin.audit.filterActorPlaceholder')}
          value={actor}
          onChange={(e) => {
            setActor(e.target.value);
            setLimit(PAGE);
          }}
          containerClassName="w-full sm:w-64"
          trailing={
            <span className="inline-flex size-11 items-center justify-center text-muted-foreground">
              <Icon icon={Search01Icon} size={18} />
            </span>
          }
        />
        <SelectField
          label={t('admin.audit.filterAction')}
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setLimit(PAGE);
          }}
          containerClassName="w-full sm:w-64"
        >
          <option value="all">{t('admin.audit.allActions')}</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {label(a)}
            </option>
          ))}
        </SelectField>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={Note01Icon} title={t('admin.audit.empty')} />
      ) : (
        <>
          <TableRegion label={t('admin.audit.caption')}>
            <table className="w-full min-w-[40rem] border-collapse">
              <caption className="sr-only">{t('admin.audit.caption')}</caption>
              <thead>
                <tr>
                  <th scope="col" className={thClass}>{t('admin.audit.when')}</th>
                  <th scope="col" className={thClass}>{t('admin.audit.actor')}</th>
                  <th scope="col" className={thClass}>{t('admin.audit.action')}</th>
                  <th scope="col" className={thClass}>{t('admin.audit.target')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={e.id}>
                    <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{dateTime(e.createdAt, '—')}</td>
                    <td className={tdClass}>{e.actor ?? <span className="text-muted-foreground">{t('admin.audit.system')}</span>}</td>
                    <td className={tdClass}>
                      <span className="block font-semibold">{label(e.action)}</span>
                      <code className="text-micro text-muted-foreground">{e.action}</code>
                    </td>
                    <td className={`${tdClass} max-w-56`}>
                      {e.target ? <code className="block truncate text-caption" title={e.target}>{e.target}</code> : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-caption text-muted-foreground" aria-live="polite">
              {t('admin.audit.showing', { shown: shown.length, total: rows.length })}
            </p>
            {rows.length > limit && (
              <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
                {t('admin.audit.more')}
              </Button>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}
