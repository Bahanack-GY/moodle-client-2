import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { UserRole, type AdminUserDto } from '@mc/types';
import { CheckmarkCircle02Icon, LockKeyIcon, Search01Icon, UserAdd01Icon, UserMultipleIcon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SelectField, TextField } from '../../components/ui/field.tsx';
import { Chip, Panel, Skeleton } from '../../components/ui/misc.tsx';
import { ConfirmDialog, Tooltip } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel } from '../../components/ui/states.tsx';
import { AdminError, RoleChip, SuperOnlyNote, TableRegion, dateTime, tdClass, thClass, useAdminRole, useNoteId } from './shared.tsx';
import { CreateUserDialog } from './CreateUserDialog.tsx';

const PAGE = 25;
const ROLES = [UserRole.STUDENT, UserRole.TEACHER, UserRole.ADMIN, UserRole.SUPERADMIN];

interface PendingChange {
  user: AdminUserDto;
  role: UserRole | null;
}

export function UsersSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user: me, setUser } = useAuth();
  const { isSuper } = useAdminRole();
  const noteId = useNoteId();
  const q = useQuery({ queryKey: qk.admin('users'), queryFn: endpoints.admin.users });
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [limit, setLimit] = useState(PAGE);
  const [confirm, setConfirm] = useState<PendingChange | null>(null);
  // `?create=1` (dashboard shortcut "Créer un compte enseignant") opens the dialog.
  const [params, setParams] = useSearchParams();
  // `?q=` comes from the top bar search (admins search accounts there).
  const [search, setSearch] = useState(() => params.get('q') ?? '');
  const urlQ = params.get('q');
  useEffect(() => {
    if (urlQ != null) setSearch(urlQ);
  }, [urlQ]);
  const [createOpen, setCreateOpenState] = useState(() => params.get('create') === '1');
  const setCreateOpen = (o: boolean) => {
    setCreateOpenState(o);
    if (!o && params.has('create')) {
      params.delete('create');
      setParams(params, { replace: true });
    }
  };

  const setRole = useMutation({
    mutationFn: ({ user, role }: PendingChange) => endpoints.admin.setRole(user.id, { role }),
    onSuccess: async (updated, { role }) => {
      toast.success(role === null ? t('admin.users.roleReset', { name: updated.name }) : t('admin.users.roleChanged', { name: updated.name }));
      setConfirm(null);
      // My own role changed: the session reflects it right away.
      if (me && updated.id === me.id) setUser({ ...me, role: updated.role });
      await qc.invalidateQueries({ queryKey: qk.adminAll });
    },
    onError: () => setConfirm(null),
  });

  const all = useMemo(() => [...(q.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'fr')), [q.data]);
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return all.filter(
      (u) => (roleFilter === 'all' || u.role === roleFilter) && (!s || u.name.toLowerCase().includes(s) || u.username.toLowerCase().includes(s)),
    );
  }, [all, search, roleFilter]);

  const request = (user: AdminUserDto, role: UserRole | null) => {
    const next = role ?? user.detectedRole;
    if (next === user.role && role !== null) return;
    // Promoting to / demoting from SUPERADMIN needs a confirmation.
    if (user.role === UserRole.SUPERADMIN || next === UserRole.SUPERADMIN) setConfirm({ user, role });
    else setRole.mutate({ user, role });
  };

  if (q.isPending) {
    return (
      <Panel aria-busy="true">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="mb-2 h-12" />
        ))}
      </Panel>
    );
  }
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;

  const shown = rows.slice(0, limit);

  /** Role select (SUPERADMIN) or chip, the "Modifié" badge and "Rétablir". */
  const roleControl = (u: AdminUserDto) => (
    <div className="flex flex-col items-start gap-1">
      {isSuper ? (
        <SelectField
          label={t('admin.users.roleOf', { name: u.name })}
          hideLabel
          value={u.role}
          disabled={setRole.isPending}
          onChange={(e) => request(u, e.target.value as UserRole)}
          containerClassName="w-[13.5rem]"
          className="text-caption"
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {t(`common.role.${r}`)}
            </option>
          ))}
        </SelectField>
      ) : (
        <RoleChip role={u.role} />
      )}
      {u.roleOverridden && (
        <div className="flex items-center gap-1">
          <Tooltip content={t('admin.users.overriddenHint')}>
            <span tabIndex={0} className="rounded-full focus-visible:outline-2 focus-visible:outline-ring">
              <Chip tone="warning">
                {t('admin.users.overridden')}
                <span className="sr-only"> — {t('admin.users.overriddenHint')}</span>
              </Chip>
            </span>
          </Tooltip>
          {isSuper && (
            <Button variant="link" onClick={() => request(u, null)} aria-label={t('admin.users.resetRoleFor', { name: u.name })} className="min-h-11 px-2 text-caption">
              {t('admin.users.resetRole')}
            </Button>
          )}
        </div>
      )}
    </div>
  );

  const confirmNext = confirm ? (confirm.role ?? confirm.user.detectedRole) : null;

  return (
    <Panel className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label={t('admin.users.search')}
          type="search"
          placeholder={t('admin.users.searchPlaceholder')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(PAGE);
          }}
          containerClassName="w-full sm:w-72"
          trailing={
            <span className="inline-flex size-11 items-center justify-center text-muted-foreground">
              <Icon icon={Search01Icon} size={18} />
            </span>
          }
        />
        <SelectField
          label={t('admin.users.roleFilter')}
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value as 'all' | UserRole);
            setLimit(PAGE);
          }}
          containerClassName="w-full sm:w-56"
        >
          <option value="all">{t('admin.users.allRoles')}</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {t(`common.role.${r}`)}
            </option>
          ))}
        </SelectField>
        <div className="flex flex-col items-start gap-1 sm:ms-auto">
          <Button
            variant="primary"
            aria-disabled={!isSuper || undefined}
            aria-describedby={!isSuper ? noteId : undefined}
            onClick={() => isSuper && setCreateOpen(true)}
          >
            <Icon icon={UserAdd01Icon} size={18} />
            {t('admin.users.create')}
          </Button>
        </div>
      </div>
      {!isSuper && <SuperOnlyNote id={noteId} />}
      <AdminError error={setRole.error} />

      {rows.length === 0 ? (
        <EmptyState icon={UserMultipleIcon} title={t('admin.users.empty')} />
      ) : (
        <>
          {/* Phone: one card per account. */}
          <ul className="flex flex-col gap-3 md:hidden" aria-label={t('admin.users.caption')}>
            {shown.map((u) => (
              <li key={u.id} className="flex flex-col gap-2 rounded-xl bg-muted p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold">{u.name}</p>
                    <p className="text-caption text-muted-foreground">{u.username}</p>
                  </div>
                  {u.moodleTokenExpired ? (
                    <Chip tone="destructive" icon={LockKeyIcon}>{t('admin.users.tokenExpired')}</Chip>
                  ) : (
                    <Chip tone="success" icon={CheckmarkCircle02Icon}>{t('admin.users.tokenOk')}</Chip>
                  )}
                </div>
                {roleControl(u)}
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-caption">
                  <dt className="text-muted-foreground">{t('admin.users.detected')}</dt>
                  <dd>{t(`common.role.${u.detectedRole}`)}</dd>
                  <dt className="text-muted-foreground">{t('admin.users.lastLogin')}</dt>
                  <dd className="tabular-nums">{dateTime(u.lastLoginAt, t('admin.users.never'))}</dd>
                  <dt className="text-muted-foreground">{t('admin.users.devices')}</dt>
                  <dd className="tabular-nums">{u.devices}</dd>
                </dl>
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
          <TableRegion label={t('admin.users.caption')}>
            <table className="w-full min-w-[56rem] border-collapse">
              <caption className="sr-only">{t('admin.users.caption')}</caption>
              <thead>
                <tr>
                  <th scope="col" className={thClass}>{t('admin.users.name')}</th>
                  <th scope="col" className={thClass}>{t('admin.users.role')}</th>
                  <th scope="col" className={thClass}>{t('admin.users.detected')}</th>
                  <th scope="col" className={thClass}>{t('admin.users.lastLogin')}</th>
                  <th scope="col" className={thClass}>{t('admin.users.token')}</th>
                  <th scope="col" className={`${thClass} text-end`}>{t('admin.users.devices')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((u) => (
                  <tr key={u.id}>
                    <th scope="row" className={`${tdClass} text-start`}>
                      <span className="block font-semibold">{u.name}</span>
                      <span className="block text-caption font-normal text-muted-foreground">{u.username}</span>
                    </th>
                    <td className={tdClass}>
                      {roleControl(u)}
                    </td>
                    <td className={`${tdClass} whitespace-nowrap`}>{t(`common.role.${u.detectedRole}`)}</td>
                    <td className={`${tdClass} whitespace-nowrap tabular-nums`}>{dateTime(u.lastLoginAt, t('admin.users.never'))}</td>
                    <td className={tdClass}>
                      {u.moodleTokenExpired ? (
                        <Chip tone="destructive" icon={LockKeyIcon}>{t('admin.users.tokenExpired')}</Chip>
                      ) : (
                        <Chip tone="success" icon={CheckmarkCircle02Icon}>{t('admin.users.tokenOk')}</Chip>
                      )}
                    </td>
                    <td className={`${tdClass} text-end tabular-nums`}>{u.devices}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-caption text-muted-foreground" aria-live="polite">
              {t('admin.users.showing', { shown: shown.length, total: rows.length })}
            </p>
            {rows.length > limit && (
              <Button variant="outline" onClick={() => setLimit((l) => l + PAGE)}>
                {t('admin.users.more')}
              </Button>
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm ? t('admin.users.confirmTitle', { name: confirm.user.name }) : ''}
        description={
          confirm
            ? confirmNext === UserRole.SUPERADMIN
              ? t('admin.users.confirmPromote', { name: confirm.user.name })
              : t('admin.users.confirmDemote', { name: confirm.user.name })
            : undefined
        }
        confirmLabel={t('admin.users.confirm')}
        destructive={confirmNext !== UserRole.SUPERADMIN}
        busy={setRole.isPending}
        onConfirm={() => confirm && setRole.mutate(confirm)}
      />
      {isSuper && <CreateUserDialog open={createOpen} onOpenChange={setCreateOpen} defaultRole={params.get('create') === '1' ? UserRole.TEACHER : undefined} />}
    </Panel>
  );
}
