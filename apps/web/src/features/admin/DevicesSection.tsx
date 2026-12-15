import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { AdminDeviceDto } from '@mc/types';
import { ComputerPhoneSyncIcon, Delete02Icon, Search01Icon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Icon } from '../../components/ui/icon.tsx';
import { Button } from '../../components/ui/button.tsx';
import { TextField } from '../../components/ui/field.tsx';
import { Panel, Skeleton } from '../../components/ui/misc.tsx';
import { ConfirmDialog } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel } from '../../components/ui/states.tsx';
import { AdminError, SuperOnlyNote, TableRegion, dateTime, tdClass, thClass, useAdminRole, useNoteId } from './shared.tsx';

export function DevicesSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { isSuper } = useAdminRole();
  const noteId = useNoteId();
  const q = useQuery({ queryKey: qk.admin('devices'), queryFn: endpoints.admin.devices });
  const [search, setSearch] = useState('');
  const [revoking, setRevoking] = useState<AdminDeviceDto | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => endpoints.admin.deleteDevice(id),
    onSuccess: async () => {
      toast.success(t('admin.devices.revoked'));
      setRevoking(null);
      await qc.invalidateQueries({ queryKey: qk.adminAll });
    },
  });

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data ?? []).filter((d) => !s || d.name.toLowerCase().includes(s) || d.username.toLowerCase().includes(s));
  }, [q.data, search]);

  if (q.isPending) {
    return (
      <Panel aria-busy="true">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="mb-2 h-11" />
        ))}
      </Panel>
    );
  }
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;
  if ((q.data ?? []).length === 0) {
    return (
      <Panel>
        <EmptyState icon={ComputerPhoneSyncIcon} title={t('admin.devices.empty')} />
      </Panel>
    );
  }

  return (
    <Panel className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <TextField
          label={t('admin.devices.search')}
          type="search"
          placeholder={t('admin.devices.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          containerClassName="w-full sm:w-80"
          trailing={
            <span className="inline-flex size-11 items-center justify-center text-muted-foreground">
              <Icon icon={Search01Icon} size={18} />
            </span>
          }
        />
        {!isSuper && <SuperOnlyNote id={noteId} />}
      </div>
      <AdminError error={revoke.error} />
      {rows.length === 0 ? (
        <p className="py-6 text-center text-body-sm text-muted-foreground">{t('admin.devices.noMatch')}</p>
      ) : (
        <TableRegion label={t('admin.devices.caption')}>
          <table className="w-full min-w-[42rem] border-collapse">
            <caption className="sr-only">{t('admin.devices.caption')}</caption>
            <thead>
              <tr>
                <th scope="col" className={thClass}>{t('admin.devices.name')}</th>
                <th scope="col" className={thClass}>{t('admin.devices.user')}</th>
                <th scope="col" className={thClass}>{t('admin.devices.created')}</th>
                <th scope="col" className={thClass}>{t('admin.devices.lastUsed')}</th>
                <th scope="col" className={`${thClass} text-end`}>{t('admin.devices.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <th scope="row" className={`${tdClass} text-start font-semibold`}>{d.name}</th>
                  <td className={tdClass}>{d.username}</td>
                  <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{dateTime(d.createdAt, '—')}</td>
                  <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{dateTime(d.lastUsedAt, t('admin.users.never'))}</td>
                  <td className={`${tdClass} text-end`}>
                    <Button
                      variant="outline-destructive"
                      size="sm"
                      aria-label={t('admin.devices.revokeFor', { name: d.name, user: d.username })}
                      aria-disabled={!isSuper || undefined}
                      aria-describedby={!isSuper ? noteId : undefined}
                      onClick={() => isSuper && setRevoking(d)}
                    >
                      <Icon icon={Delete02Icon} size={18} />
                      {t('admin.devices.revoke')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={t('admin.devices.confirmTitle')}
        description={revoking ? t('admin.devices.confirmBody', { name: revoking.name, user: revoking.username }) : undefined}
        confirmLabel={t('admin.devices.revoke')}
        destructive
        busy={revoke.isPending}
        onConfirm={() => revoking && revoke.mutate(revoking.id)}
      />
    </Panel>
  );
}
