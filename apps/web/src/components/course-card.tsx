/**
 * CourseCard (spec §5.4): tinted by a stable hash of the course id, the whole
 * card is one link; "Télécharger" sits outside the link (desktop only).
 */
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { CheckmarkCircle02Icon, CloudDownloadIcon, Download04Icon } from '@hugeicons/core-free-icons';
import type { CourseListItem } from '../api/types.ts';
import type { CourseOffline } from '../lib/domain.ts';
import { Icon, Spinner } from './ui/icon.tsx';
import { Button } from './ui/button.tsx';
import { ProgressBar } from './ui/misc.tsx';
import { Tooltip } from './ui/overlay.tsx';
import { cn, tintFor, TINT_CLASSES } from '../lib/utils.ts';
import { formatPercent } from '../lib/format.ts';
import { prefetchPath } from '../app/prefetch.ts';

export function OfflinePill({ offline }: { offline: CourseOffline }) {
  const { t } = useTranslation();
  const conf =
    offline.state === 'downloaded'
      ? { icon: CheckmarkCircle02Icon, cls: 'text-success', label: t('courses.card.offlineDownloaded') }
      : offline.state === 'partial'
        ? {
            icon: CloudDownloadIcon,
            cls: 'text-warning',
            label: `${t('courses.card.offlinePartial')} · ${t('courses.card.offlinePartialFiles', { count: offline.files })}`,
          }
        : { icon: CloudDownloadIcon, cls: 'text-muted-foreground', label: t('courses.card.offlineNone') };
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-2xl bg-card px-2.5 py-1 text-micro font-bold text-foreground">
      <Icon icon={conf.icon} size={16} className={cn('shrink-0', conf.cls)} />
      <span className="min-w-0">{conf.label}</span>
    </span>
  );
}

export interface CourseCardProps {
  course: CourseListItem;
  /** Desktop only (device availability). */
  offline?: CourseOffline | null;
  onDownload?: () => void;
  downloading?: boolean;
  /** When set, the download button is aria-disabled with this tooltip. */
  downloadDisabledReason?: string | null;
  /** Offline and not downloaded: the card can't be opened. */
  unavailable?: boolean;
  className?: string;
}

export function CourseCard({ course, offline, onDownload, downloading, downloadDisabledReason, unavailable, className }: CourseCardProps) {
  const { t } = useTranslation();
  const tint = TINT_CLASSES[tintFor(course.id)];
  const canDownload = !!onDownload && !!offline && offline.state !== 'downloaded';

  const body = (
    <>
      <div className="flex min-h-7 flex-wrap items-center gap-2 pe-12">
        {course.shortName && <span className={cn('text-micro font-bold', tint.text)}>{course.shortName}</span>}
        {offline && <OfflinePill offline={offline} />}
      </div>
      <span className="line-clamp-2 text-subsection font-extrabold">{course.title}</span>
      {course.teachers && course.teachers.length > 0 && (
        <span className="truncate text-caption text-muted-foreground">{t('courses.card.teachers', { names: [...new Set(course.teachers)].join(', ') })}</span>
      )}
      {course.progress != null && (
        <span className="mt-auto flex items-center gap-3 pt-1">
          <ProgressBar value={course.progress} label={t('courses.card.progress', { name: course.title })} trackClassName="bg-card" fillClassName={tint.fill} />
          <span className="text-caption font-bold tabular-nums">{formatPercent(course.progress)}</span>
        </span>
      )}
    </>
  );

  return (
    <div className={cn('relative flex rounded-xl', tint.bg, className)}>
      {unavailable ? (
        <Tooltip content={t('courses.card.notAvailableOffline')}>
          <a
            role="link"
            aria-disabled="true"
            tabIndex={0}
            aria-describedby={`unavail-${course.id}`}
            className="flex min-h-40 w-full cursor-not-allowed flex-col gap-2 rounded-xl p-4 opacity-60"
          >
            {body}
            <span id={`unavail-${course.id}`} className="sr-only">
              {t('courses.card.notAvailableOffline')}
            </span>
          </a>
        </Tooltip>
      ) : (
        <Link
          to={`/courses/${course.id}`}
          onMouseEnter={() => prefetchPath(`/courses/${course.id}`)}
          onFocus={() => prefetchPath(`/courses/${course.id}`)}
          className="flex min-h-40 w-full flex-col gap-2 rounded-xl p-4 text-foreground hover:ring-2 hover:ring-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {body}
        </Link>
      )}
      {canDownload && (
        <span className="absolute end-2 top-2">
          {downloading ? (
            <span className="inline-flex size-11 items-center justify-center rounded-full bg-card text-primary" role="status">
              <Spinner size={18} />
              <span className="sr-only">{t('common.loading')}</span>
            </span>
          ) : downloadDisabledReason ? (
            <Tooltip content={downloadDisabledReason}>
              <Button variant="card" size="icon" aria-disabled="true" aria-label={`${t('courses.card.download', { name: course.title })} — ${downloadDisabledReason}`}>
                <Icon icon={Download04Icon} />
              </Button>
            </Tooltip>
          ) : (
            <Button variant="card" size="icon" onClick={onDownload} aria-label={t('courses.card.download', { name: course.title })}>
              <Icon icon={Download04Icon} />
            </Button>
          )}
        </span>
      )}
    </div>
  );
}
