/**
 * Desktop device storage: POST /files/:id/download stores a file on this
 * device. Tracks in-flight / failed downloads app-wide so every screen
 * (course list, course detail, media library) shows the same state.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { endpoints } from '../api/endpoints.ts';
import { qk } from '../api/queries.ts';

export type TransferState = 'downloading' | 'failed';

interface DownloadsValue {
  transfers: Record<string, TransferState>;
  /** Download files (sequentially, so one failure doesn't stop the rest). */
  download: (fileIds: string[]) => Promise<void>;
  remove: (fileId: string) => Promise<void>;
  isBusy: (fileIds: string[]) => boolean;
}

const Ctx = createContext<DownloadsValue | null>(null);

export function DownloadsProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [transfers, setTransfers] = useState<Record<string, TransferState>>({});

  const set = (id: string, s: TransferState | null) =>
    setTransfers((m) => {
      const next = { ...m };
      if (s) next[id] = s;
      else delete next[id];
      return next;
    });

  const download = useCallback(
    async (fileIds: string[]) => {
      for (const id of fileIds) set(id, 'downloading');
      for (const id of fileIds) {
        try {
          await endpoints.downloadFile(id);
          set(id, null);
        } catch {
          set(id, 'failed');
        }
        await qc.invalidateQueries({ queryKey: qk.filesAll });
      }
    },
    [qc],
  );

  const remove = useCallback(
    async (fileId: string) => {
      await endpoints.removeDownload(fileId);
      set(fileId, null);
      await qc.invalidateQueries({ queryKey: qk.filesAll });
    },
    [qc],
  );

  const value = useMemo<DownloadsValue>(
    () => ({ transfers, download, remove, isBusy: (ids) => ids.some((id) => transfers[id] === 'downloading') }),
    [transfers, download, remove],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDownloads(): DownloadsValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useDownloads outside DownloadsProvider');
  return ctx;
}
