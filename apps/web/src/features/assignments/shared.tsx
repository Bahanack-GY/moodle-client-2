import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  Calendar03Icon,
  CloudUploadIcon,
  Doc01Icon,
  File01Icon,
  FileAudioIcon,
  FileImageIcon,
  FileVideoIcon,
  FileZipIcon,
  Pdf01Icon,
  Ppt01Icon,
  Xls01Icon,
} from '@hugeicons/core-free-icons';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { formatBytes, formatLongDate, formatTime } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';

export function fileIcon(mime: string | null | undefined, name = ''): IconSvg {
  const m = (mime ?? '').toLowerCase();
  const n = name.toLowerCase();
  if (m === 'application/pdf' || n.endsWith('.pdf')) return Pdf01Icon;
  if (m.includes('wordprocessing') || m.includes('msword') || /\.(docx?|odt|txt)$/.test(n)) return Doc01Icon;
  if (m.includes('spreadsheet') || m.includes('excel') || /\.(xlsx?|ods|csv)$/.test(n)) return Xls01Icon;
  if (m.includes('presentation') || m.includes('powerpoint') || /\.(pptx?|odp)$/.test(n)) return Ppt01Icon;
  if (m.startsWith('image/')) return FileImageIcon;
  if (m.startsWith('video/')) return FileVideoIcon;
  if (m.startsWith('audio/')) return FileAudioIcon;
  if (m.includes('zip') || /\.(zip|rar|7z|tar|gz)$/.test(n)) return FileZipIcon;
  return File01Icon;
}

/** Extension label from a file name: "PDF". */
export function extLabel(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1]!.toUpperCase() : '';
}

export interface FileLike {
  filename: string;
  mimeType: string | null;
  fileSize: number | null;
}

/** One file row: type icon tile, name, type · size, optional "pending" hint and trailing action. */
export function FileRow({ file, trailing, pending }: { file: FileLike; trailing?: ReactNode; pending?: boolean }) {
  const { t } = useTranslation();
  const meta = [extLabel(file.filename), formatBytes(file.fileSize)].filter(Boolean).join(' · ');
  return (
    <li className="grid min-h-14 grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-muted">
      <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon icon={fileIcon(file.mimeType, file.filename)} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-body-sm font-semibold" title={file.filename}>
          {file.filename}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {meta && <span className="text-caption text-muted-foreground tabular-nums">{meta}</span>}
          {pending && (
            <span className="inline-flex items-center gap-1 text-caption font-semibold text-warning">
              <Icon icon={CloudUploadIcon} size={14} />
              {t('assignments.submission.filePending')}
            </span>
          )}
        </span>
      </span>
      {trailing ?? <span />}
    </li>
  );
}

/** Calendar days between today and `iso` (0 = today, negative = past). */
export function calendarDaysUntil(iso: string, now: Date = new Date()): number {
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const d = new Date(iso);
  const b = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** "Dans 2 jours" / "Dans 5 heures" / "Échéance dépassée". */
export function relativeDue(t: TFunction, iso: string, now: Date = new Date()): string {
  const ms = new Date(iso).getTime() - now.getTime();
  if (ms < 0) return t('assignments.due.past');
  const hours = ms / 3_600_000;
  if (hours < 24) return t('assignments.due.inHours', { count: Math.max(1, Math.ceil(hours)) });
  const days = calendarDaysUntil(iso, now);
  if (days <= 0) return t('assignments.due.today');
  return t('assignments.due.inDays', { count: days });
}

/** "À rendre le lundi 16 décembre à 23:59". */
export function dueText(t: TFunction, iso: string | null): string {
  if (!iso) return t('assignments.due.none');
  return t('assignments.due.on', { date: formatLongDate(iso), time: formatTime(iso) });
}

export function DueLine({ iso, className }: { iso: string | null; className?: string }) {
  const { t } = useTranslation();
  return (
    <p className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm', className)}>
      <Icon icon={Calendar03Icon} size={18} className="shrink-0 text-muted-foreground" />
      <span className="font-semibold">{dueText(t, iso)}</span>
      {iso && <span className="text-muted-foreground">· {relativeDue(t, iso)}</span>}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Lightweight markup for the online-text editor. The textarea holds readable
// text (**bold**, *italic*, "- " lists, [text](url)); Moodle stores HTML.
// The HTML is always sanitised again before rendering.
// ---------------------------------------------------------------------------
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(s: string): string {
  return escapeHtml(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

export function markupToHtml(text: string): string {
  const blocks = text
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  return blocks
    .map((b) => {
      const lines = b.split('\n');
      if (lines.every((l) => /^\s*-\s+/.test(l))) {
        return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*-\s+/, ''))}</li>`).join('')}</ul>`;
      }
      return `<p>${lines.map(inline).join('<br>')}</p>`;
    })
    .join('');
}

function nodeToMarkup(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\s+/g, ' ');
  if (!(node instanceof Element)) return '';
  const inner = () => Array.from(node.childNodes).map(nodeToMarkup).join('');
  switch (node.tagName) {
    case 'STRONG':
    case 'B':
      return `**${inner()}**`;
    case 'EM':
    case 'I':
      return `*${inner()}*`;
    case 'A': {
      const href = node.getAttribute('href');
      return href ? `[${inner()}](${href})` : inner();
    }
    case 'BR':
      return '\n';
    case 'LI':
      return `- ${inner().trim()}\n`;
    case 'UL':
    case 'OL':
      return `${inner().trim()}\n\n`;
    case 'P':
    case 'DIV':
    case 'H3':
    case 'H4':
      return `${inner().trim()}\n\n`;
    default:
      return inner();
  }
}

export function htmlToMarkup(html: string | null | undefined): string {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(doc.body.childNodes)
    .map(nodeToMarkup)
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
