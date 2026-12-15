/**
 * Calls and shared files inside a conversation (ADR-010): the call buttons of
 * the thread header, call log lines, file messages and the paperclip.
 */
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Attachment01Icon, Call02Icon, CallIncoming01Icon, CallMissed01Icon, CallOutgoing01Icon, Download01Icon, File01Icon, Video01Icon } from '@hugeicons/core-free-icons';
import type { CallMedia, ChatMessageDto } from '@mc/types';
import type { TFunction } from 'i18next';
import { errorMessage } from '../../api/errors.ts';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { formatBytes, formatTime } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';
import { useCalls } from './CallProvider.tsx';
import type { CallPeer } from './call-state.ts';
import { FileTooLargeError, saveSharedFile, shareFile } from './chat-files.ts';

const roundBtn =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-full text-primary hover:bg-primary-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground aria-disabled:hover:bg-transparent';

/** "Appel audio" / "Appel vidéo" buttons (thread header). Disabled offline, with the reason. */
export function CallButtons({ peer }: { peer: CallPeer }) {
  const { t } = useTranslation();
  const calls = useCalls();
  const hintId = useId();
  if (!calls) return null;
  const busy = calls.state.phase !== 'idle' && calls.state.phase !== 'ended';
  const reason = calls.unavailableReason ?? (busy ? t('calls.callInProgress') : null);
  const button = (media: CallMedia) => {
    const label = media === 'video' ? t('calls.videoCallWith', { name: peer.name }) : t('calls.audioCallWith', { name: peer.name });
    return (
      <button
        type="button"
        className={roundBtn}
        aria-label={label}
        title={reason ? `${label} — ${reason}` : label}
        aria-disabled={reason ? true : undefined}
        aria-describedby={reason ? hintId : undefined}
        onClick={() => {
          if (reason) toast(reason);
          else calls.start(peer, media);
        }}
      >
        <Icon icon={media === 'video' ? Video01Icon : Call02Icon} />
      </button>
    );
  };
  return (
    <div className="flex shrink-0 items-center gap-1">
      {button('audio')}
      {button('video')}
      {reason && (
        <span id={hintId} className="sr-only">
          {reason}
        </span>
      )}
      {calls.unavailableReason && <span className="hidden text-micro font-semibold text-muted-foreground xl:inline">{calls.unavailableReason}</span>}
    </div>
  );
}

export function callDurationText(t: TFunction, sec: number): string {
  if (sec < 60) return t('calls.durationSec', { count: sec });
  const min = Math.round(sec / 60);
  if (min < 60) return t('calls.durationMin', { count: min });
  return t('calls.durationHour', { h: Math.floor(min / 60), m: String(min % 60).padStart(2, '0') });
}

/** What a call line says, from this user's side. */
export function callLogText(t: TFunction, m: ChatMessageDto, myId: number): { text: string; tone: 'missed' | 'normal'; icon: typeof Call02Icon } {
  const c = m.call!;
  const media = c.media === 'video' ? 'Video' : 'Audio';
  const iCalled = c.callerMoodleUserId === myId || (c.callerMoodleUserId === 0 && m.senderMoodleUserId === myId);
  if (c.outcome === 'completed') {
    return { text: t(`calls.log.completed${media}`, { duration: callDurationText(t, c.durationSec ?? 0) }), tone: 'normal', icon: iCalled ? CallOutgoing01Icon : CallIncoming01Icon };
  }
  if (c.outcome === 'declined') return { text: t(`calls.log.declined${media}`), tone: 'normal', icon: CallMissed01Icon };
  return iCalled
    ? { text: t(`calls.log.noAnswer${media}`), tone: 'normal', icon: CallOutgoing01Icon }
    : { text: t(`calls.log.missed${media}`), tone: 'missed', icon: CallMissed01Icon };
}

/** A call in the thread: a centred line, with "Rappeler" when it didn't connect. */
export function CallLogLine({ message, myId, peer }: { message: ChatMessageDto; myId: number; peer: CallPeer }) {
  const { t } = useTranslation();
  const calls = useCalls();
  const { text, tone, icon } = callLogText(t, message, myId);
  const canCallBack = message.call!.outcome !== 'completed' && calls && !calls.unavailableReason && (calls.state.phase === 'idle' || calls.state.phase === 'ended');
  return (
    <div className="my-2 flex flex-wrap items-center justify-center gap-2" data-kind="call">
      <p className={cn('inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-caption font-semibold', tone === 'missed' ? 'bg-destructive-subtle text-destructive-subtle-foreground' : 'bg-muted text-muted-foreground')}>
        <Icon icon={icon} size={16} />
        <span>{text}</span>
        <span aria-hidden="true">·</span>
        <time dateTime={message.sentAt} className="tabular-nums">
          {formatTime(message.sentAt)}
        </time>
      </p>
      {canCallBack && (
        <button
          type="button"
          onClick={() => calls.start(peer, message.call!.media)}
          aria-label={t('calls.log.callBackLabel', { name: peer.name })}
          className="min-h-11 rounded-full px-3 text-caption font-bold text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t('calls.log.callBack')}
        </button>
      )}
    </div>
  );
}

/** Content of a file bubble: name, size, download. */
export function FileMessageBody({ message, mine }: { message: ChatMessageDto; mine: boolean }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const f = message.file!;
  return (
    <span className="flex items-center gap-3 whitespace-normal">
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl', mine ? 'bg-primary-foreground/15' : 'bg-card')}>
        <Icon icon={File01Icon} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-semibold">{f.filename}</span>
        <span className={cn('text-micro', mine ? 'opacity-80' : 'text-muted-foreground')}>{formatBytes(f.size)}</span>
      </span>
      <button
        type="button"
        aria-label={t('calls.download', { file: f.filename })}
        title={t('calls.download', { file: f.filename })}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void saveSharedFile(f.id, f.filename)
            .catch(() => toast.error(t('calls.downloadFailed')))
            .finally(() => setBusy(false));
        }}
        className={cn(
          'inline-flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
          mine ? 'hover:bg-primary-foreground/15' : 'hover:bg-card',
        )}
      >
        {busy ? <Spinner size={18} /> : <Icon icon={Download01Icon} />}
      </button>
    </span>
  );
}

/** The composer's paperclip: send a file to the other person (online only). */
export function AttachButton({ peer }: { peer: CallPeer }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const calls = useCalls();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const hintId = useId();
  const reason = calls?.unavailableReason ?? null;
  const label = t('calls.attachLabel', { name: peer.name });

  async function send(file: File) {
    setUploading(true);
    try {
      await shareFile(qc, peer.moodleUserId, file);
    } catch (err) {
      toast.error(err instanceof FileTooLargeError ? t('calls.fileTooLarge') : `${t('calls.uploadFailed')} ${errorMessage(t, err)}`);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <>
      <input ref={inputRef} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="chat-file-input" onChange={(e) => e.target.files?.[0] && void send(e.target.files[0])} />
      <button
        type="button"
        className={cn(roundBtn, 'text-foreground')}
        aria-label={label}
        title={reason ? `${t('calls.attach')} — ${reason}` : t('calls.attach')}
        aria-disabled={reason || uploading ? true : undefined}
        aria-describedby={reason ? hintId : undefined}
        onClick={() => {
          if (reason) toast(reason);
          else if (!uploading) inputRef.current?.click();
        }}
      >
        {uploading ? <Spinner /> : <Icon icon={Attachment01Icon} />}
      </button>
      {reason && (
        <span id={hintId} className="sr-only">
          {reason}
        </span>
      )}
    </>
  );
}
