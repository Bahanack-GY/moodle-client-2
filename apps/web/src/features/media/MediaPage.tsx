/**
 * Media library (spec §5.9): every course file, on this device (desktop) or
 * in the cloud. Thumbnails/previews are fetched as blobs (the content route
 * needs the bearer token) and revoked when no longer shown.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { MediaFileDto } from '@mc/types';
import {
  CheckmarkCircle02Icon,
  CloudDownloadIcon,
  Delete02Icon,
  Download04Icon,
  File01Icon,
  Folder02Icon,
  GridViewIcon,
  HardDriveIcon,
  Image01Icon,
  ListViewIcon,
  MusicNote01Icon,
  PlayCircleIcon,
  Search01Icon,
  Video01Icon,
} from '@hugeicons/core-free-icons';
import { useFiles } from '../../api/queries.ts';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Button, buttonVariants } from '../../components/ui/button.tsx';
import { SelectField } from '../../components/ui/field.tsx';
import { Icon, Spinner, type IconSvg } from '../../components/ui/icon.tsx';
import { Meter, Panel, Segmented, Skeleton, Switch } from '../../components/ui/misc.tsx';
import { ConfirmDialog, Dialog, DialogContent, DialogFooter, Tooltip } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, LoadingHint, OfflineBanner } from '../../components/ui/states.tsx';
import { mediaKind, type MediaKind } from '../../lib/domain.ts';
import { useDownloads } from '../../lib/downloads.tsx';
import { formatBytes } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';
import { getCapabilities } from '../../runtime.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { fileIcon, fileTypeLabel, openFile, useBlobUrl } from '../courses/files.tsx';
import { SearchInput } from '../courses/SearchInput.tsx';

type KindFilter = 'all' | MediaKind;
type View = 'grid' | 'list';

const KIND_ICONS: Record<KindFilter, IconSvg | undefined> = {
  all: undefined,
  document: File01Icon,
  image: Image01Icon,
  video: Video01Icon,
  audio: MusicNote01Icon,
};

function Thumb({ file, size = 'tile' }: { file: MediaFileDto; size?: 'tile' | 'row' }) {
  const kind = mediaKind(file.mimeType);
  const { online } = useSync();
  const caps = getCapabilities();
  const canFetch = kind === 'image' && (!caps.deviceStorage || file.downloaded || online);
  const blob = useBlobUrl(file.id, canFetch);
  const iconSize = size === 'tile' ? 32 : 20;
  return (
    <span
      className={cn(
        'relative flex items-center justify-center overflow-hidden bg-muted text-muted-foreground',
        size === 'tile' ? 'aspect-[4/3] w-full rounded-t-2xl' : 'size-11 shrink-0 rounded-lg',
      )}
    >
      {blob.url ? (
        <img src={blob.url} alt="" className="size-full object-cover" />
      ) : (
        <Icon icon={fileIcon(file.mimeType, file.filename)} size={iconSize} />
      )}
      {kind === 'video' && size === 'tile' && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-card/90 text-foreground">
            <Icon icon={PlayCircleIcon} size={28} />
          </span>
        </span>
      )}
    </span>
  );
}

function Availability({ file }: { file: MediaFileDto }) {
  const { t } = useTranslation();
  return file.downloaded ? (
    <span className="inline-flex items-center gap-1 text-caption font-semibold text-foreground">
      <Icon icon={CheckmarkCircle02Icon} size={16} className="text-success" />
      <span className="sr-only sm:not-sr-only">{t('media.onDevice')}</span>
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-caption font-semibold text-muted-foreground">
      <Icon icon={CloudDownloadIcon} size={16} />
      <span className="sr-only sm:not-sr-only">{t('media.inCloud')}</span>
    </span>
  );
}

function Preview({ file, onClose }: { file: MediaFileDto; onClose: () => void }) {
  const { t } = useTranslation();
  const caps = getCapabilities();
  const { online } = useSync();
  const downloads = useDownloads();
  const [confirm, setConfirm] = useState(false);
  const kind = mediaKind(file.mimeType);
  const available = !caps.deviceStorage || file.downloaded || online;
  const previewable = kind !== 'document';
  const blob = useBlobUrl(file.id, previewable && available);
  const busy = downloads.transfers[file.id] === 'downloading';

  let body: React.ReactNode;
  if (!available) body = <p className="text-body-sm text-muted-foreground">{t('media.previewCloud')}</p>;
  else if (!previewable) {
    body = (
      <div className="flex flex-col items-center gap-3 rounded-xl bg-muted p-8 text-muted-foreground">
        <Icon icon={fileIcon(file.mimeType, file.filename)} size={48} />
        <p className="text-body-sm">{t('media.previewUnavailable')}</p>
      </div>
    );
  } else if (blob.loading) {
    body = (
      <p role="status" className="flex items-center gap-2 text-body-sm text-muted-foreground">
        <Spinner size={18} />
        {t('media.previewLoading')}
      </p>
    );
  } else if (blob.error || !blob.url) body = <p className="text-body-sm text-muted-foreground">{t('media.previewError')}</p>;
  else if (kind === 'image') body = <img src={blob.url} alt={file.filename} className="max-h-[60dvh] w-full rounded-xl bg-muted object-contain" />;
  else if (kind === 'video') body = <video controls src={blob.url} className="max-h-[60dvh] w-full rounded-xl bg-muted" aria-label={file.filename} />;
  else body = <audio controls src={blob.url} className="w-full" aria-label={file.filename} />;

  const save = () =>
    openFile(file.id, file.filename, 'save').catch(() => {
      toast.error(t('media.downloadFailed'));
    });

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent title={file.filename} description={t('media.preview', { name: file.filename })} size="lg">
          {body}
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-body-sm">
            <dt className="text-muted-foreground">{t('media.details.course')}</dt>
            <dd>{file.courseTitle ?? '—'}</dd>
            {file.moduleName && (
              <>
                <dt className="text-muted-foreground">{t('media.details.module')}</dt>
                <dd>{file.moduleName}</dd>
              </>
            )}
            <dt className="text-muted-foreground">{t('media.details.size')}</dt>
            <dd className="tabular-nums">{formatBytes(file.fileSize)}</dd>
            <dt className="text-muted-foreground">{t('media.details.type')}</dt>
            <dd>{fileTypeLabel(file.filename) || file.mimeType}</dd>
          </dl>
          <DialogFooter>
            {caps.deviceStorage ? (
              file.downloaded ? (
                <Button variant="outline-destructive" onClick={() => setConfirm(true)}>
                  <Icon icon={Delete02Icon} size={18} />
                  {t('media.remove')}
                </Button>
              ) : (
                <Button
                  disabled={!online || busy}
                  aria-busy={busy || undefined}
                  onClick={async () => {
                    await downloads.download([file.id]);
                    toast.success(t('media.downloaded', { name: file.filename }));
                  }}
                >
                  {busy ? <Spinner size={18} /> : <Icon icon={Download04Icon} size={18} />}
                  {t('media.downloadToDevice')}
                </Button>
              )
            ) : (
              <Button onClick={() => void save()}>
                <Icon icon={Download04Icon} size={18} />
                {t('media.download')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('media.removeTitle', { name: file.filename })}
        description={t('media.removeBody')}
        confirmLabel={t('media.remove')}
        destructive
        onConfirm={async () => {
          await downloads.remove(file.id);
          setConfirm(false);
          toast.success(t('media.removed', { count: 1 }));
          onClose();
        }}
      />
    </>
  );
}

export function MediaPage() {
  const { t } = useTranslation();
  const caps = getCapabilities();
  const { state: sync, online } = useSync();
  const files = useFiles();
  const downloads = useDownloads();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [course, setCourse] = useState('all');
  const [onDeviceOnly, setOnDeviceOnly] = useState(false);
  const [view, setView] = useState<View>('grid');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [confirmBulk, setConfirmBulk] = useState(false);

  usePageTitle(t('media.title'), caps.deviceStorage ? t('media.subtitleDesktop') : t('media.subtitleWeb'));

  const all = useMemo(() => files.data ?? [], [files.data]);
  const courses = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of all) if (f.courseId) m.set(f.courseId, f.courseTitle ?? f.courseId);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'fr'));
  }, [all]);
  const used = all.filter((f) => f.downloaded).reduce((n, f) => n + (f.fileSize ?? 0), 0);
  const total = all.reduce((n, f) => n + (f.fileSize ?? 0), 0);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all
      .filter(
        (f) =>
          (kind === 'all' || mediaKind(f.mimeType) === kind) &&
          (course === 'all' || f.courseId === course) &&
          (!onDeviceOnly || f.downloaded) &&
          (!needle || f.filename.toLowerCase().includes(needle)),
      )
      .sort((a, b) => a.filename.localeCompare(b.filename, 'fr'));
  }, [all, q, kind, course, onDeviceOnly]);

  const preview = previewId ? all.find((f) => f.id === previewId) : undefined;
  const filtered = q.trim() !== '' || kind !== 'all' || course !== 'all' || onDeviceOnly;
  const anySelected = selected.size > 0;
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const clearFilters = () => {
    setQ('');
    setKind('all');
    setCourse('all');
    setOnDeviceOnly(false);
  };

  const removeSelected = async () => {
    const ids = [...selected];
    for (const id of ids) await downloads.remove(id);
    setSelected(new Set());
    setConfirmBulk(false);
    toast.success(t('media.removed', { count: ids.length }));
  };

  const openable = (f: MediaFileDto) => !caps.deviceStorage || f.downloaded || online;

  const tileButton = (f: MediaFileDto, className: string, children: React.ReactNode) => {
    if (!openable(f)) {
      return (
        <Tooltip content={t('media.cloudOnlyOffline')}>
          <button type="button" aria-disabled="true" className={cn(className, 'cursor-not-allowed opacity-60')}>
            {children}
            <span className="sr-only">. {t('media.cloudOnlyOffline')}</span>
          </button>
        </Tooltip>
      );
    }
    return (
      <button type="button" onClick={() => setPreviewId(f.id)} aria-haspopup="dialog" className={className}>
        {children}
      </button>
    );
  };

  const checkbox = (f: MediaFileDto) =>
    caps.deviceStorage && f.downloaded ? (
      <label
        className={cn(
          'absolute start-2 top-2 z-10 flex size-11 cursor-pointer items-center justify-center rounded-full bg-card/90 transition-opacity',
          anySelected || selected.has(f.id) ? 'opacity-100' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
        )}
      >
        <input type="checkbox" checked={selected.has(f.id)} onChange={() => toggle(f.id)} aria-label={t('media.select', { name: f.filename })} className="size-[1.125rem] cursor-pointer" />
      </label>
    ) : null;

  return (
    <>
      {sync.phase === 'offline' && <OfflineBanner savedAt={sync.lastSyncedAt} />}

      {caps.deviceStorage && (
        <Panel className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
          <span className="flex items-center gap-2 text-body-sm font-semibold">
            <Icon icon={HardDriveIcon} className="text-primary" />
            {t('media.storage', { size: formatBytes(used) })}
          </span>
          <Meter
            value={used}
            max={Math.max(total, 1)}
            label={t('media.storageLabel')}
            valueText={t('media.storage', { size: formatBytes(used) })}
            className="sm:flex-1"
          />
          <Link to="/settings#stockage" className="inline-flex min-h-11 items-center text-body-sm font-semibold text-primary hover:underline">
            {t('media.manageStorage')}
          </Link>
        </Panel>
      )}

      <div role="group" aria-label={t('media.toolbar')} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <SearchInput label={t('media.search')} placeholder={t('media.searchPlaceholder')} value={q} onChange={setQ} className="w-full sm:w-64" />
          <SelectField label={t('media.course')} hideLabel value={course} onChange={(e) => setCourse(e.target.value)} containerClassName="w-full sm:w-64">
            <option value="all">{t('media.allCourses')}</option>
            {courses.map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </SelectField>
          <Segmented<View>
            label={t('common.view.label')}
            value={view}
            onChange={setView}
            className="ms-auto"
            options={[
              { value: 'grid', label: <span className="sr-only">{t('common.view.grid')}</span>, icon: GridViewIcon, ariaLabel: t('common.view.grid') },
              { value: 'list', label: <span className="sr-only">{t('common.view.list')}</span>, icon: ListViewIcon, ariaLabel: t('common.view.list') },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div role="group" aria-label={t('media.typeFilter')} className="flex flex-wrap gap-2">
            {(['all', 'document', 'image', 'video', 'audio'] as const).map((k) => {
              const icon = KIND_ICONS[k];
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                  className={cn(
                    'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-body-sm font-semibold transition-colors',
                    kind === k ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong bg-card text-foreground hover:bg-muted',
                  )}
                >
                  {icon && <Icon icon={icon} size={18} />}
                  {t(`media.type.${k}`)}
                </button>
              );
            })}
          </div>
          {caps.deviceStorage && (
            <div className="sm:ms-auto">
              <Switch id="media-on-device" label={t('media.onDeviceOnly')} checked={onDeviceOnly} onCheckedChange={setOnDeviceOnly} />
            </div>
          )}
        </div>
      </div>

      {anySelected && (
        <div role="region" aria-label={t('media.selected', { count: selected.size })} className="sticky top-16 z-20 flex flex-wrap items-center gap-3 rounded-xl bg-primary-subtle px-4 py-2 text-primary-subtle-foreground md:top-4">
          <span className="text-body-sm font-bold">{t('media.selected', { count: selected.size })}</span>
          <Button variant="ghost" onClick={() => setSelected(new Set())} className="hover:bg-card">
            {t('media.clearSelection')}
          </Button>
          <Button variant="destructive" className="ms-auto" onClick={() => setConfirmBulk(true)}>
            <Icon icon={Delete02Icon} size={18} />
            {t('media.bulkRemove', { count: selected.size })}
          </Button>
        </div>
      )}

      {files.isPending ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-4 sm:grid-cols-[repeat(auto-fill,minmax(11.25rem,1fr))]">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="aspect-[4/5] rounded-2xl" />
          ))}
          <LoadingHint />
        </div>
      ) : files.isError ? (
        <ErrorPanel error={files.error} onRetry={() => void files.refetch()} />
      ) : all.length === 0 || (caps.deviceStorage && onDeviceOnly && !q && kind === 'all' && course === 'all' && shown.length === 0) ? (
        <Panel>
          <EmptyState
            icon={Folder02Icon}
            title={t('media.emptyTitle')}
            body={caps.deviceStorage ? t('media.empty') : t('media.emptyWeb')}
            action={
              <Link to="/courses" className={buttonVariants({ variant: 'primary' })}>
                {t('media.browseCourses')}
              </Link>
            }
          />
        </Panel>
      ) : shown.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Search01Icon}
            title={t('media.noMatch')}
            action={
              filtered && (
                <Button variant="outline" onClick={clearFilters}>
                  {t('media.clearFilters')}
                </Button>
              )
            }
          />
        </Panel>
      ) : view === 'grid' ? (
        <ul aria-label={t('media.count', { count: shown.length })} className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11.25rem,1fr))] sm:gap-4">
          {shown.map((f) => (
            <li key={f.id} className="group relative">
              {checkbox(f)}
              {tileButton(
                f,
                'flex h-full w-full flex-col rounded-2xl bg-card text-start text-card-foreground hover:ring-2 hover:ring-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:border dark:border-border',
                <>
                  <Thumb file={f} />
                  <span className="flex flex-1 flex-col gap-1 p-3">
                    <span className="line-clamp-2 text-body-sm font-bold break-words">{f.filename}</span>
                    <span className="truncate text-caption text-muted-foreground">{f.courseTitle}</span>
                    <span className="mt-auto flex items-center justify-between gap-2 pt-1">
                      <span className="text-caption text-muted-foreground tabular-nums">{formatBytes(f.fileSize)}</span>
                      {caps.deviceStorage && <Availability file={f} />}
                    </span>
                  </span>
                </>,
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Panel className="p-2 sm:p-3">
          <ul aria-label={t('media.count', { count: shown.length })} className="flex flex-col divide-y divide-border">
            {shown.map((f) => (
              <li key={f.id} className="group relative flex items-center gap-2">
                {caps.deviceStorage && (
                  <span className="flex size-11 shrink-0 items-center justify-center">
                    {f.downloaded && (
                      <input
                        type="checkbox"
                        checked={selected.has(f.id)}
                        onChange={() => toggle(f.id)}
                        aria-label={t('media.select', { name: f.filename })}
                        className="size-[1.125rem] cursor-pointer"
                      />
                    )}
                  </span>
                )}
                {tileButton(
                  f,
                  'flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                  <>
                    <Thumb file={f} size="row" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-body-sm font-bold">{f.filename}</span>
                      <span className="truncate text-caption text-muted-foreground">
                        {f.courseTitle} · {formatBytes(f.fileSize)}
                      </span>
                    </span>
                    {caps.deviceStorage && <Availability file={f} />}
                  </>,
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {preview && <Preview file={preview} onClose={() => setPreviewId(null)} />}
      <ConfirmDialog
        open={confirmBulk}
        onOpenChange={setConfirmBulk}
        title={t('media.bulkRemoveTitle', { count: selected.size })}
        description={t('media.removeBody')}
        confirmLabel={t('media.remove')}
        destructive
        onConfirm={() => void removeSelected()}
      />
    </>
  );
}
