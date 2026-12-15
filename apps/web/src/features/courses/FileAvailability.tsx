/**
 * Trailing availability control of a file row (spec §5.5 table).
 * Desktop: cloud / downloading / on device / failed / unavailable offline.
 * Web: no device store, so a plain "open" button.
 */
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { MediaFileDto } from '@mc/types';
import {
  AlertCircleIcon,
  ArrowUpRight01Icon,
  CheckmarkCircle02Icon,
  CloudDownloadIcon,
  Delete02Icon,
  MoreVerticalIcon,
} from '@hugeicons/core-free-icons';
import type { FileRefDto } from '../../api/types.ts';
import { Button } from '../../components/ui/button.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Menu, MenuContent, MenuItem, MenuTrigger, Tooltip } from '../../components/ui/overlay.tsx';
import { useDownloads } from '../../lib/downloads.tsx';
import { formatBytes } from '../../lib/format.ts';
import { getCapabilities } from '../../runtime.ts';
import { useOnline } from '../../sync/SyncProvider.tsx';
import { openFile } from './files.tsx';

/** `title`: the resource's name in the course, when it differs from the file name (used in button names). */
export function FileAvailability({ file, media, title }: { file: FileRefDto; media: MediaFileDto | undefined; title?: string }) {
  const { t } = useTranslation();
  const online = useOnline();
  const caps = getCapabilities();
  const downloads = useDownloads();
  const name = title && title !== file.filename ? `${title} (${file.filename})` : file.filename;
  const size = formatBytes(file.fileSize);

  const open = () =>
    openFile(file.id, name).catch(() => {
      toast.error(t('courses.module.openFailed'));
    });

  if (!caps.deviceStorage) {
    return (
      <Button variant="ghost" size="icon" onClick={() => void open()} aria-label={t('courses.module.openExternal', { name })} className="text-muted-foreground hover:text-foreground">
        <Icon icon={ArrowUpRight01Icon} />
      </Button>
    );
  }

  const transfer = downloads.transfers[file.id];
  const downloaded = !!media?.downloaded;

  if (transfer === 'downloading') {
    return (
      <span className="inline-flex min-h-11 items-center gap-2 px-2 text-caption font-semibold text-primary" aria-label={t('courses.module.downloadingLabel', { name })}>
        <Spinner size={20} />
        <span className="hidden sm:inline">{t('courses.module.downloading')}</span>
      </span>
    );
  }

  if (transfer === 'failed') {
    return (
      <Button
        variant="ghost"
        onClick={() => void downloads.download([file.id])}
        aria-label={t('courses.module.retryLabel', { name })}
        disabled={!online}
        className="px-3 text-destructive hover:bg-destructive-subtle"
      >
        <Icon icon={AlertCircleIcon} />
        <span className="hidden sm:inline">{t('courses.module.retry')}</span>
      </Button>
    );
  }

  if (downloaded) {
    return (
      <span className="inline-flex items-center">
        <Button variant="ghost" onClick={() => void open()} aria-label={t('courses.module.onDeviceLabel', { name })} className="px-3">
          <Icon icon={CheckmarkCircle02Icon} className="text-success" />
          <span className="hidden text-caption font-semibold text-foreground md:inline">{t('courses.module.onDevice')}</span>
        </Button>
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t('courses.module.fileMenu', { name })} className="text-muted-foreground">
              <Icon icon={MoreVerticalIcon} />
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem icon={Delete02Icon} destructive onSelect={() => void downloads.remove(file.id)}>
              {t('courses.module.removeFromDevice')}
            </MenuItem>
          </MenuContent>
        </Menu>
      </span>
    );
  }

  if (!online) {
    return (
      <Tooltip content={t('courses.module.offlineTooltip')}>
        <Button variant="ghost" size="icon" aria-disabled="true" aria-label={t('courses.module.offlineLabel', { name })} className="text-muted-foreground">
          <Icon icon={CloudDownloadIcon} />
        </Button>
      </Tooltip>
    );
  }

  return (
    <Tooltip content={t('courses.module.cloudTooltip')}>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => void downloads.download([file.id])}
        aria-label={t('courses.module.download', { name, size })}
        className="text-muted-foreground hover:text-foreground"
      >
        <Icon icon={CloudDownloadIcon} />
      </Button>
    </Tooltip>
  );
}
