import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { UpdateServerConfigRequest } from '@mc/types';
import { AlertCircleIcon, CheckmarkCircle02Icon, Key01Icon, Megaphone01Icon, RefreshIcon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Icon } from '../../components/ui/icon.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SelectField, TextArea, TextField } from '../../components/ui/field.tsx';
import { Chip, Panel, PanelHeader, Skeleton, Switch } from '../../components/ui/misc.tsx';
import { ErrorPanel } from '../../components/ui/states.tsx';
import { formatShortDate, formatTime } from '../../lib/format.ts';
import { AdminError, SuperOnlyNote, useAdminRole, useNoteId } from './shared.tsx';
import { PasswordToggle } from '../login/PasswordToggle.tsx';

const INTERVALS = [60, 300, 600, 900, 1800, 3600];

export function ConfigSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { isSuper } = useAdminRole();
  const noteId = useNoteId();
  const q = useQuery({ queryKey: qk.admin('config'), queryFn: endpoints.admin.config });

  const [interval, setIntervalSec] = useState(300);
  const [announcement, setAnnouncement] = useState('');
  const [annError, setAnnError] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);

  useEffect(() => {
    if (q.data) {
      setIntervalSec(q.data.autoSyncIntervalSec);
      setAnnouncement(q.data.announcement ?? '');
    }
  }, [q.data]);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: qk.adminAll });
    await qc.invalidateQueries({ queryKey: qk.publicConfig });
  };

  const update = useMutation({
    mutationFn: (body: UpdateServerConfigRequest & { _toast: string }) => {
      const { _toast: _ignored, ...rest } = body;
      return endpoints.admin.updateConfig(rest);
    },
    onSuccess: async (_res, body) => {
      toast.success(body._toast);
      await refresh();
    },
  });
  const saveToken = useMutation({
    mutationFn: (value: string) => endpoints.admin.setServerToken(value),
    onSuccess: async () => {
      toast.success(t('admin.config.tokenSaved'));
      setToken('');
      await refresh();
    },
  });

  if (q.isPending) {
    return (
      <div className="flex flex-col gap-5" aria-busy="true">
        <Skeleton className="h-40 rounded-3xl" />
        <Skeleton className="h-56 rounded-3xl" />
      </div>
    );
  }
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;
  const c = q.data;
  const disabledProps = (busy = false) =>
    isSuper ? { disabled: busy } : { 'aria-disabled': true as const, 'aria-describedby': noteId };

  const intervalOptions = INTERVALS.includes(c.autoSyncIntervalSec) ? INTERVALS : [...INTERVALS, c.autoSyncIntervalSec].sort((a, b) => a - b);
  const intervalLabel = (s: number) =>
    s % 60 === 0 ? t('admin.config.minutes', { count: s / 60 }) : t('admin.config.seconds', { count: s });

  const publish = (e: FormEvent) => {
    e.preventDefault();
    if (!isSuper) return;
    if (!announcement.trim()) {
      setAnnError(t('admin.config.emptyAnnouncement'));
      return;
    }
    setAnnError(null);
    update.mutate({ announcement: announcement.trim(), _toast: t('admin.config.published') });
  };

  const submitToken = (e: FormEvent) => {
    e.preventDefault();
    if (!isSuper) return;
    if (!token.trim()) {
      setTokenError(t('admin.config.tokenRequired'));
      return;
    }
    setTokenError(null);
    saveToken.mutate(token.trim());
  };

  return (
    <>
      {!isSuper && <SuperOnlyNote id={noteId} />}
      <AdminError error={update.error} />

      <Panel aria-labelledby="cfg-announcement">
        <PanelHeader id="cfg-announcement" title={t('admin.config.announcementTitle')} />
        <div className="mb-4 flex items-start gap-2.5 rounded-xl bg-muted p-3 text-body-sm">
          <Icon icon={Megaphone01Icon} size={20} className="mt-px shrink-0 text-muted-foreground" />
          {c.announcement ? (
            <p>
              <span className="font-semibold">{t('admin.config.current')}</span> {c.announcement}
            </p>
          ) : (
            <p className="text-muted-foreground">{t('admin.config.none')}</p>
          )}
        </div>
        <form noValidate onSubmit={publish} className="flex flex-col gap-3">
          <TextArea
            label={t('admin.config.announcementLabel')}
            description={t('admin.config.announcementHelp')}
            value={announcement}
            maxLength={500}
            onChange={(e) => {
              setAnnouncement(e.target.value);
              if (annError) setAnnError(null);
            }}
            error={annError}
            readOnly={!isSuper}
            className="min-h-24"
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" {...disabledProps(update.isPending)}>
              <Icon icon={Megaphone01Icon} size={18} />
              {t('admin.config.publish')}
            </Button>
            {c.announcement && (
              <Button
                variant="outline-destructive"
                {...disabledProps(update.isPending)}
                onClick={() => {
                  if (!isSuper) return;
                  setAnnouncement('');
                  update.mutate({ announcement: null, _toast: t('admin.config.cleared') });
                }}
              >
                {t('admin.config.clear')}
              </Button>
            )}
          </div>
        </form>
      </Panel>

      <Panel aria-labelledby="cfg-sync">
        <PanelHeader id="cfg-sync" title={t('admin.config.syncTitle')} />
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (isSuper) update.mutate({ autoSyncIntervalSec: interval, _toast: t('admin.config.saved') });
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <SelectField
            label={t('admin.config.interval')}
            value={String(interval)}
            onChange={(e) => setIntervalSec(Number(e.target.value))}
            disabled={!isSuper}
            containerClassName="w-full sm:w-72"
          >
            {intervalOptions.map((s) => (
              <option key={s} value={s}>
                {intervalLabel(s)}
              </option>
            ))}
          </SelectField>
          <Button type="submit" variant="secondary" {...disabledProps(update.isPending)}>
            <Icon icon={RefreshIcon} size={18} />
            {t('admin.config.saveInterval')}
          </Button>
          <p className="w-full text-caption text-muted-foreground">{t('admin.config.intervalHelp')}</p>
        </form>
      </Panel>

      {/* ADR-013: the sign-up forms offered on the login page. */}
      <Panel aria-labelledby="cfg-registration">
        <PanelHeader id="cfg-registration" title={t('registration.config.title')} />
        <p className="-mt-2 mb-3 text-body-sm text-muted-foreground">{t('registration.config.help')}</p>
        {!c.serverTokenSet && (
          <p role="note" className="mb-3 flex items-start gap-2 rounded-xl bg-warning-subtle p-3 text-body-sm text-warning-subtle-foreground">
            <Icon icon={AlertCircleIcon} size={20} className="mt-px shrink-0" />
            {t('registration.config.needsToken')}
          </p>
        )}
        <div className="flex flex-col divide-y divide-border">
          <div className="pb-3">
            <Switch
              id="cfg-student-signup"
              label={t('registration.config.students')}
              description={t('registration.config.studentsHelp')}
              checked={c.studentSignupOpen !== false}
              disabled={!isSuper || update.isPending}
              onCheckedChange={(v) => update.mutate({ studentSignupOpen: v, _toast: t('registration.config.saved') })}
            />
          </div>
          <div className="pt-3">
            <Switch
              id="cfg-teacher-applications"
              label={t('registration.config.teachers')}
              description={t('registration.config.teachersHelp')}
              checked={c.teacherApplicationsOpen !== false}
              disabled={!isSuper || update.isPending}
              onCheckedChange={(v) => update.mutate({ teacherApplicationsOpen: v, _toast: t('registration.config.saved') })}
            />
          </div>
        </div>
      </Panel>

      <Panel aria-labelledby="cfg-token">
        <PanelHeader
          id="cfg-token"
          title={t('admin.config.tokenTitle')}
          action={
            c.serverTokenSet ? (
              <Chip tone="success" icon={CheckmarkCircle02Icon}>{t('admin.config.tokenSet')}</Chip>
            ) : (
              <Chip tone="warning" icon={AlertCircleIcon}>{t('admin.config.tokenMissing')}</Chip>
            )
          }
        />
        <div className="flex flex-col gap-3">
          {c.serverTokenSet && c.serverTokenSetAt && (
            <p className="text-body-sm">
              {t('admin.config.tokenSetBy', {
                user: c.serverTokenUsername ?? '—',
                date: formatShortDate(c.serverTokenSetAt),
                time: formatTime(c.serverTokenSetAt),
              })}
            </p>
          )}
          <p className="text-body-sm text-muted-foreground">{t('admin.config.tokenHelp')}</p>
          <AdminError error={saveToken.error} />
          <form noValidate onSubmit={submitToken} className="flex flex-wrap items-end gap-3">
            <TextField
              label={t('admin.config.newToken')}
              description={t('admin.config.newTokenHelp')}
              type={showToken ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                if (tokenError) setTokenError(null);
              }}
              error={tokenError}
              readOnly={!isSuper || saveToken.isPending}
              containerClassName="w-full sm:w-96"
              trailing={<PasswordToggle shown={showToken} onToggle={() => setShowToken((s) => !s)} />}
            />
            <Button type="submit" {...disabledProps(saveToken.isPending)} className="sm:mb-6">
              <Icon icon={Key01Icon} size={18} />
              {t('admin.config.saveToken')}
            </Button>
          </form>
        </div>
      </Panel>
    </>
  );
}
