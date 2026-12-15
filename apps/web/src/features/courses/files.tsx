/**
 * File helpers shared by the course detail and the media library:
 * type icons, blob URLs (the content route needs the bearer token, so
 * <img src> can't point at it directly) and "open / save" actions.
 */
import { useEffect, useState } from 'react';
import {
  AssignmentsIcon,
  BubbleChatIcon,
  Doc01Icon,
  File01Icon,
  FileAudioIcon,
  FileImageIcon,
  FileVideoIcon,
  FileZipIcon,
  Folder01Icon,
  Link01Icon,
  Note01Icon,
  Pdf01Icon,
  Ppt01Icon,
  TaskDone01Icon,
  Xls01Icon,
} from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import type { IconSvg } from '../../components/ui/icon.tsx';

/** Type icon for a file, from its MIME type and extension (spec §5.5 table). */
export function fileIcon(mime: string | null | undefined, filename = ''): IconSvg {
  const m = (mime ?? '').toLowerCase();
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (m === 'application/pdf' || ext === 'pdf') return Pdf01Icon;
  if (m.startsWith('image/')) return FileImageIcon;
  if (m.startsWith('video/')) return FileVideoIcon;
  if (m.startsWith('audio/')) return FileAudioIcon;
  if (m.includes('zip') || m.includes('compressed') || ['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return FileZipIcon;
  if (m.includes('spreadsheet') || m.includes('excel') || ['xls', 'xlsx', 'ods', 'csv'].includes(ext)) return Xls01Icon;
  if (m.includes('presentation') || m.includes('powerpoint') || ['ppt', 'pptx', 'odp'].includes(ext)) return Ppt01Icon;
  if (m.includes('word') || m.startsWith('text/') || ['doc', 'docx', 'odt', 'txt', 'rtf'].includes(ext)) return Doc01Icon;
  return File01Icon;
}

/** Leading icon for a Moodle module without files. */
export function moduleIcon(modType: string): IconSvg {
  switch (modType) {
    case 'folder':
      return Folder01Icon;
    case 'url':
      return Link01Icon;
    case 'assign':
      return AssignmentsIcon;
    case 'forum':
      return BubbleChatIcon;
    case 'quiz':
      return TaskDone01Icon;
    case 'page':
    case 'label':
    case 'book':
      return Note01Icon;
    default:
      return File01Icon;
  }
}

/** Short human type: "PDF", "DOCX"… from the file name. */
export function fileTypeLabel(filename: string): string {
  const ext = filename.split('.').pop();
  return ext && ext !== filename ? ext.toUpperCase() : '';
}

/** Object URL for a file's bytes; revoked on unmount / change. */
export function useBlobUrl(fileId: string | null, enabled = true) {
  const [state, setState] = useState<{ url: string | null; error: boolean; loading: boolean }>({ url: null, error: false, loading: false });
  useEffect(() => {
    if (!fileId || !enabled) {
      setState({ url: null, error: false, loading: false });
      return;
    }
    const ctrl = new AbortController();
    let url: string | null = null;
    setState({ url: null, error: false, loading: true });
    endpoints
      .fileBlob(fileId, ctrl.signal)
      .then((blob) => {
        url = URL.createObjectURL(blob);
        setState({ url, error: false, loading: false });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setState({ url: null, error: true, loading: false });
      });
    return () => {
      ctrl.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [fileId, enabled]);
  return state;
}

/** Fetch a file and hand it to the browser: open in a new tab, or save it. */
export async function openFile(fileId: string, filename: string, mode: 'open' | 'save' = 'open') {
  const blob = await endpoints.fileBlob(fileId);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  if (mode === 'save') a.download = filename;
  else {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
