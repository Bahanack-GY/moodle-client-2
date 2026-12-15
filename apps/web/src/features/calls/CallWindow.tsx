/**
 * The call window (ADR-010), built on @livekit/components-react: LiveKitRoom,
 * VideoTrack, RoomAudioRenderer and the hooks (useTrackToggle,
 * useMediaDeviceSelect, useConnectionQualityIndicator...), rendered with our
 * own buttons, Hugeicons and theme tokens.
 *
 * Two sizes, same room connection: full (a modal dialog; the app behind is
 * inert; Échap réduit) and mini (a floating window while the user keeps
 * working). Lazy chunk: livekit-client only loads when a call starts or rings.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  VideoTrack,
  isTrackReference,
  useConnectionQualityIndicator,
  useConnectionState,
  useIsSpeaking,
  useLocalParticipant,
  useMediaDeviceSelect,
  useRemoteParticipants,
  useStartAudio,
  useTrackToggle,
  useTracks,
  type TrackReference,
} from '@livekit/components-react';
import { ConnectionQuality, ConnectionState, Track, type Participant } from 'livekit-client';
import {
  Attachment01Icon,
  CallEnd01Icon,
  Download01Icon,
  File01Icon,
  Maximize01Icon,
  Mic01Icon,
  MicOff01Icon,
  Minimize01Icon,
  ScreenShareIcon,
  ScreenShareOffIcon,
  Settings02Icon,
  SignalFullIcon,
  SignalLowIcon,
  SignalMediumIcon,
  SignalNoIcon,
  Video01Icon,
  VideoOffIcon,
  VolumeHighIcon,
} from '@hugeicons/core-free-icons';
import type { ChatMessageDto } from '@mc/types';
import type { TFunction } from 'i18next';
import { useMessages } from '../../api/queries.ts';
import { errorMessage } from '../../api/errors.ts';
import { useUser } from '../../auth/AuthProvider.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Icon, Spinner, type IconSvg } from '../../components/ui/icon.tsx';
import { Avatar } from '../../components/ui/misc.tsx';
import { Menu, MenuContent, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from '../../components/ui/overlay.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { formatBytes, formatTime } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';
import { useCalls } from './CallProvider.tsx';
import { formatClock, type CallState } from './call-state.ts';
import { FileTooLargeError, saveSharedFile, shareFile } from './chat-files.ts';
import './call.css';

type Mode = 'full' | 'mini';

export default function CallWindow() {
  const { t } = useTranslation();
  const calls = useCalls()!;
  const { state, minimised, setMinimised } = calls;
  const mode: Mode = minimised ? 'mini' : 'full';
  const live = (state.phase === 'outgoing' || state.phase === 'accepting' || state.phase === 'active') && state.join !== null;
  const name = state.peer?.name ?? '';
  const stateRef = useRef(state);
  stateRef.current = state;

  // Focus: the dialog heading when full, the "Agrandir" button when mini; back to where the user was afterwards.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const expandRef = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    returnTo.current = document.activeElement as HTMLElement | null;
    return () => {
      const el = returnTo.current;
      if (el && el.isConnected) setTimeout(() => el.focus(), 0);
    };
  }, []);
  useEffect(() => {
    if (mode === 'full') headingRef.current?.focus();
    else expandRef.current?.focus();
  }, [mode]);
  useEffect(() => {
    if (mode !== 'full') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && state.phase !== 'ended') {
        e.preventDefault();
        setMinimised(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, setMinimised, state.phase]);

  const title = state.media === 'video' ? t('calls.videoCallWith', { name }) : t('calls.audioCallWith', { name });
  const frame = cn(
    'mc-call fixed z-50 flex flex-col overflow-hidden bg-card text-card-foreground',
    mode === 'full'
      ? 'inset-0 gap-3 p-3 sm:p-5 lg:inset-5 lg:rounded-3xl lg:border lg:border-border lg:shadow-raised'
      : 'inset-x-4 bottom-4 gap-2 rounded-3xl border border-border p-3 shadow-raised sm:start-auto sm:end-6 sm:bottom-6 sm:w-80',
  );
  const a11y =
    mode === 'full'
      ? ({ role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'call-title' } as const)
      : ({ role: 'region', 'aria-labelledby': 'call-title' } as const);

  const header = (status: ReactNode, extra?: ReactNode) => (
    <header className="flex items-center gap-3">
      {mode === 'full' && <Avatar name={name} size={40} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 id="call-title" ref={headingRef} tabIndex={-1} className={cn('truncate outline-none', mode === 'full' ? 'text-subsection' : 'text-body-sm font-bold')}>
          {title}
        </h2>
        <div className="flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground">{status}</div>
      </div>
      {extra}
      {mode === 'full' ? (
        <Button variant="ghost" size="icon" aria-label={t('calls.controls.minimise')} title={t('calls.controls.minimise')} onClick={() => setMinimised(true)} disabled={state.phase === 'ended'}>
          <Icon icon={Minimize01Icon} />
        </Button>
      ) : (
        <Button ref={expandRef} variant="ghost" size="icon" aria-label={t('calls.controls.expand')} title={t('calls.controls.expand')} onClick={() => setMinimised(false)}>
          <Icon icon={Maximize01Icon} />
        </Button>
      )}
    </header>
  );

  if (live) {
    return (
      <LiveKitRoom
        key={state.join!.token}
        serverUrl={state.join!.url}
        token={state.join!.token}
        connect
        audio
        video={state.media === 'video'}
        options={{ adaptiveStream: true, dynacast: true }}
        onMediaDeviceFailure={() => toast.error(t('calls.deviceError'))}
        onDisconnected={() => {
          // The room closed (call ended elsewhere, or the network is gone for good).
          setTimeout(() => {
            const s = stateRef.current;
            if (s.phase === 'active' || s.phase === 'outgoing') calls.hangup();
          }, 1500);
        }}
        className={frame}
        {...a11y}
      >
        <LiveCall mode={mode} header={header} state={state} />
      </LiveKitRoom>
    );
  }

  // Not in the room: dialling, joining, or the summary after the end.
  const ended = state.phase === 'ended';
  const statusText = ended ? endedText(t, state) : state.phase === 'accepting' ? t('calls.status.connecting') : t('calls.status.ringing');
  return (
    <section className={frame} {...a11y}>
      {header(<span>{statusText}</span>)}
      <div className={cn('flex flex-1 flex-col items-center justify-center gap-4 rounded-2xl bg-muted', mode === 'mini' && 'py-4')}>
        <Avatar name={name} size={mode === 'full' ? 112 : 56} />
        <p className={cn('flex items-center gap-2 font-semibold', mode === 'full' ? 'text-section' : 'text-body-sm')} aria-live="polite">
          {!ended && <Spinner size={18} />}
          {statusText}
        </p>
      </div>
      {!ended && (
        <div className="flex justify-center">
          <HangupButton onClick={calls.hangup} mode={mode} label={t('calls.controls.cancel')} />
        </div>
      )}
    </section>
  );
}

function endedText(t: TFunction, s: CallState): string {
  const name = s.peer?.name ?? '';
  switch (s.endedReason) {
    case 'missed':
      return s.role === 'caller' ? t('calls.ended.noAnswer', { name }) : t('calls.ended.missed', { name });
    case 'declined':
      return s.role === 'caller' ? t('calls.ended.declined', { name }) : t('calls.ended.completed');
    case 'busy':
      return t('calls.ended.busy', { name });
    case 'failed':
      return t('calls.ended.failed');
    case 'elsewhere':
      return t('calls.ended.elsewhere');
    default:
      return t('calls.ended.completed');
  }
}

// ------------------------------------------------------------------ in the room

function LiveCall({ mode, header, state }: { mode: Mode; header: (status: ReactNode, extra?: ReactNode) => ReactNode; state: CallState }) {
  const { t } = useTranslation();
  const calls = useCalls()!;
  const { announce } = useSync();
  const name = state.peer?.name ?? '';
  const remotes = useRemoteParticipants();
  const remote = remotes[0];
  const connection = useConnectionState();
  const { localParticipant } = useLocalParticipant();
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const visible = (tr: (typeof tracks)[number]): tr is TrackReference => isTrackReference(tr) && !tr.publication.isMuted && !!tr.publication.track;
  const remoteScreen = tracks.find((tr) => tr.source === Track.Source.ScreenShare && !tr.participant.isLocal && visible(tr)) as TrackReference | undefined;
  const remoteCam = tracks.find((tr) => tr.source === Track.Source.Camera && !tr.participant.isLocal && visible(tr)) as TrackReference | undefined;
  const localCam = tracks.find((tr) => tr.source === Track.Source.Camera && tr.participant.isLocal && visible(tr)) as TrackReference | undefined;
  const sharing = tracks.some((tr) => tr.source === Track.Source.ScreenShare && tr.participant.isLocal && visible(tr));

  // Connected = the other person is in the room. The timer starts then.
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  useEffect(() => {
    if (remote && connectedAt === null) {
      setConnectedAt(Date.now());
      calls.remoteJoined();
      announce(t('calls.connected', { name }));
    }
  }, [remote, connectedAt, calls, announce, t, name]);
  // They left (closed the tab, lost the network for good): end here too.
  useEffect(() => {
    if (connectedAt === null || remote) return;
    const id = setTimeout(() => {
      announce(t('calls.remoteLeft', { name }));
      calls.hangup();
    }, 3000);
    return () => clearTimeout(id);
  }, [remote, connectedAt, calls, announce, t, name]);

  const now = useNow(connectedAt !== null);
  const clock = connectedAt !== null ? formatClock((now - connectedAt) / 1000) : null;
  const status =
    connection === ConnectionState.Reconnecting || connection === ConnectionState.SignalReconnecting
      ? t('calls.status.reconnecting')
      : connectedAt === null
        ? state.role === 'caller'
          ? t('calls.status.ringing')
          : t('calls.status.connecting')
        : null;

  const [filesOpen, setFilesOpen] = useState(false);
  const files = useCallFiles(state);
  const [seenFiles, setSeenFiles] = useState(0);
  const unseen = filesOpen ? 0 : Math.max(0, files.length - seenFiles);
  useEffect(() => {
    if (filesOpen) setSeenFiles(files.length);
  }, [filesOpen, files.length]);

  const main = remoteScreen ?? remoteCam;
  // The hook throws without a participant (no context here): fall back to me, ignore it until they join.
  const speakingAny = useIsSpeaking(remote ?? localParticipant);
  const speaking = !!remote && speakingAny;

  return (
    <>
      <RoomAudioRenderer />
      {header(
        <>
          {clock !== null && (
            <span role="timer" aria-label={t('calls.duration')} className="font-semibold text-foreground tabular-nums">
              {clock}
            </span>
          )}
          {status && <span>{status}</span>}
          {sharing && <span className="font-semibold text-primary">{t('calls.yourScreen')}</span>}
        </>,
        <QualityIndicator participant={localParticipant} compact={mode === 'mini'} />,
      )}

      <div className={cn('flex min-h-0 flex-1 gap-3', mode === 'full' && 'flex-col lg:flex-row')}>
        {/* Stage */}
        <div className={cn('relative min-h-0 flex-1 overflow-hidden rounded-2xl bg-muted', mode === 'mini' ? 'aspect-video' : 'min-h-48')}>
          {main ? (
            <VideoTrack
              trackRef={main}
              className={cn(main === remoteScreen && 'mc-contain')}
              aria-label={main === remoteScreen ? t('calls.screenOf', { name }) : t('calls.cameraOf', { name })}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center">
              <span className={cn('rounded-full p-1 transition-shadow', speaking && 'ring-4 ring-success')}>
                <Avatar name={name} size={mode === 'full' ? 112 : 48} />
              </span>
              {mode === 'full' && <p className="text-body-sm text-muted-foreground" aria-hidden={remote ? undefined : true /* repeats the header status */}>{remote ? (state.media === 'video' ? t('calls.cameraOffFor', { name }) : name) : status}</p>}
            </div>
          )}
          {/* Their camera, small, while they share their screen. */}
          {remoteScreen && remoteCam && mode === 'full' && (
            <div className="absolute top-3 end-3 aspect-video w-32 overflow-hidden rounded-xl border-2 border-card sm:w-48">
              <VideoTrack trackRef={remoteCam} aria-label={t('calls.cameraOf', { name })} />
            </div>
          )}
          {/* My camera. */}
          {localCam && (
            <div className={cn('absolute overflow-hidden rounded-xl border-2 border-card', mode === 'full' ? 'end-3 bottom-3 aspect-video w-28 sm:w-44' : 'end-2 bottom-2 aspect-video w-20')}>
              <VideoTrack trackRef={localCam} className="mc-mirror" aria-label={t('calls.yourCamera')} />
            </div>
          )}
          <StartAudioButton />
        </div>

        {mode === 'full' && filesOpen && <FilesPanel state={state} files={files} onClose={() => setFilesOpen(false)} />}
      </div>

      <Controls mode={mode} filesOpen={filesOpen} onToggleFiles={() => setFilesOpen((v) => !v)} unseenFiles={unseen} />
      <FileAnnouncer files={files} name={name} />
    </>
  );
}

/** Ticks every second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [on]);
  return now;
}

const QUALITY: Record<string, { icon: IconSvg; tone: string; key: 'excellent' | 'good' | 'poor' | 'lost' | 'unknown' }> = {
  [ConnectionQuality.Excellent]: { icon: SignalFullIcon, tone: 'text-success', key: 'excellent' },
  [ConnectionQuality.Good]: { icon: SignalMediumIcon, tone: 'text-warning', key: 'good' },
  [ConnectionQuality.Poor]: { icon: SignalLowIcon, tone: 'text-destructive', key: 'poor' },
  [ConnectionQuality.Lost]: { icon: SignalNoIcon, tone: 'text-destructive', key: 'lost' },
  [ConnectionQuality.Unknown]: { icon: SignalMediumIcon, tone: 'text-muted-foreground', key: 'unknown' },
};

function QualityIndicator({ participant, compact }: { participant: Participant; compact?: boolean }) {
  const { t } = useTranslation();
  const { quality } = useConnectionQualityIndicator({ participant });
  const q = QUALITY[quality] ?? QUALITY[ConnectionQuality.Unknown]!;
  const label = t('calls.quality.label', { level: t(`calls.quality.${q.key}`) });
  return (
    <span className={cn('inline-flex items-center gap-1 text-caption font-semibold', q.tone)} title={label}>
      <Icon icon={q.icon} size={18} />
      <span className={compact ? 'sr-only' : 'sr-only sm:not-sr-only'}>{label}</span>
    </span>
  );
}

function StartAudioButton() {
  const { t } = useTranslation();
  const { canPlayAudio, mergedProps } = useStartAudio({ props: {} });
  if (canPlayAudio) return null;
  return (
    <div className="absolute inset-x-0 top-3 flex justify-center">
      <Button onClick={mergedProps.onClick} variant="primary">
        <Icon icon={VolumeHighIcon} />
        {t('calls.startAudio')}
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ controls

function RoundButton({
  icon,
  label,
  onClick,
  pressed,
  danger,
  disabled,
  badge,
  mode,
  ...rest
}: {
  icon: IconSvg;
  label: string;
  onClick?: () => void;
  pressed?: boolean;
  danger?: boolean;
  disabled?: boolean;
  badge?: number;
  mode: Mode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      disabled={disabled}
      {...rest}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50',
        mode === 'full' ? 'size-14' : 'size-11',
        danger ? 'bg-destructive text-destructive-foreground hover:opacity-90' : 'bg-muted text-foreground hover:bg-input',
        rest.className,
      )}
    >
      <Icon icon={icon} size={mode === 'full' ? 24 : 20} />
      {!!badge && (
        <span aria-hidden="true" className="absolute -top-1 -end-1 min-w-5 rounded-full bg-primary px-1 text-micro font-bold text-primary-foreground">
          {badge}
        </span>
      )}
    </button>
  );
}

function HangupButton({ onClick, mode, label }: { onClick: () => void; mode: Mode; label: string }) {
  return <RoundButton icon={CallEnd01Icon} label={label} onClick={onClick} danger mode={mode} className={mode === 'full' ? 'w-20' : 'w-14'} />;
}

const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function';

function Controls({ mode, filesOpen, onToggleFiles, unseenFiles }: { mode: Mode; filesOpen: boolean; onToggleFiles: () => void; unseenFiles: number }) {
  const { t } = useTranslation();
  const calls = useCalls()!;
  const onDeviceError = (e: Error) => {
    if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast.error(t('calls.deviceError'));
  };
  const mic = useTrackToggle({ source: Track.Source.Microphone, onDeviceError });
  const cam = useTrackToggle({ source: Track.Source.Camera, onDeviceError });
  const screen = useTrackToggle({
    source: Track.Source.ScreenShare,
    captureOptions: { audio: true, selfBrowserSurface: 'exclude', surfaceSwitching: 'include' },
    onDeviceError: (e: Error) => {
      if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') toast.error(t('calls.screenError'));
    },
  });

  return (
    <div role="toolbar" aria-label={t('calls.controls.label')} className={cn('flex flex-wrap items-center justify-center', mode === 'full' ? 'gap-3' : 'gap-2')}>
      <RoundButton
        mode={mode}
        icon={mic.enabled ? Mic01Icon : MicOff01Icon}
        label={mic.enabled ? t('calls.controls.mute') : t('calls.controls.unmute')}
        pressed={!mic.enabled}
        disabled={mic.pending}
        onClick={() => void mic.toggle()}
        className={cn(!mic.enabled && 'bg-destructive-subtle text-destructive-subtle-foreground hover:bg-destructive-subtle')}
      />
      {mode === 'full' && (
        <>
          <RoundButton
            mode={mode}
            icon={cam.enabled ? Video01Icon : VideoOffIcon}
            label={cam.enabled ? t('calls.controls.cameraOff') : t('calls.controls.cameraOn')}
            pressed={cam.enabled}
            disabled={cam.pending}
            onClick={() => void cam.toggle()}
          />
          {canShareScreen() && (
            <RoundButton
              mode={mode}
              icon={screen.enabled ? ScreenShareOffIcon : ScreenShareIcon}
              label={screen.enabled ? t('calls.controls.stopShare') : t('calls.controls.shareScreen')}
              pressed={screen.enabled}
              disabled={screen.pending}
              onClick={() => void screen.toggle()}
              className={cn(screen.enabled && 'bg-primary-subtle text-primary-subtle-foreground hover:bg-primary-subtle')}
            />
          )}
          <DeviceMenu />
          <RoundButton
            mode={mode}
            icon={Attachment01Icon}
            label={unseenFiles > 0 ? t('calls.controls.filesNew', { count: unseenFiles }) : t('calls.controls.files')}
            pressed={filesOpen}
            badge={unseenFiles}
            onClick={onToggleFiles}
            aria-controls="call-files"
            aria-expanded={filesOpen}
          />
        </>
      )}
      <HangupButton mode={mode} onClick={calls.hangup} label={t('calls.controls.hangup')} />
    </div>
  );
}

function DeviceMenu() {
  const { t } = useTranslation();
  const mics = useMediaDeviceSelect({ kind: 'audioinput' });
  const cams = useMediaDeviceSelect({ kind: 'videoinput' });
  const speakers = useMediaDeviceSelect({ kind: 'audiooutput' });
  const canPickSpeaker = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype && speakers.devices.length > 0;
  const group = (label: string, sel: ReturnType<typeof useMediaDeviceSelect>) =>
    sel.devices.length > 0 && (
      <>
        <MenuLabel>{label}</MenuLabel>
        <MenuRadioGroup value={sel.activeDeviceId} onValueChange={(id) => void sel.setActiveMediaDevice(id).catch(() => toast.error(t('calls.deviceError')))}>
          {sel.devices.map((d, i) => (
            <MenuRadioItem key={d.deviceId || i} value={d.deviceId}>
              {d.label || t('calls.controls.deviceN', { n: i + 1 })}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </>
    );
  return (
    <Menu>
      <MenuTrigger asChild>
        <RoundButton mode="full" icon={Settings02Icon} label={t('calls.controls.devices')} />
      </MenuTrigger>
      <MenuContent align="center" className="max-h-[60vh] w-72 overflow-y-auto">
        {group(t('calls.controls.microphones'), mics)}
        {cams.devices.length > 0 && <MenuSeparator />}
        {group(t('calls.controls.cameras'), cams)}
        {canPickSpeaker && <MenuSeparator />}
        {canPickSpeaker && group(t('calls.controls.speakers'), speakers)}
      </MenuContent>
    </Menu>
  );
}

// ------------------------------------------------------------------ files shared during the call

/** File messages of this conversation since the call started (they are also in the thread). */
function useCallFiles(state: CallState): ChatMessageDto[] {
  const key = state.call?.conversationKey ?? null;
  const messages = useMessages(key);
  const since = state.call?.createdAt ?? '';
  return useMemo(() => (messages.data ?? []).filter((m) => m.kind === 'file' && m.file && m.sentAt >= since), [messages.data, since]);
}

/** Announces files the other person shares. */
function FileAnnouncer({ files, name }: { files: ChatMessageDto[]; name: string }) {
  const { t } = useTranslation();
  const me = useUser().moodleUserId;
  const { announce } = useSync();
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (known.current === null) {
      known.current = new Set(files.map((f) => f.id));
      return;
    }
    for (const f of files) {
      if (known.current.has(f.id)) continue;
      known.current.add(f.id);
      if (f.senderMoodleUserId !== me && f.file) {
        const msg = t('calls.fileShared', { name, file: f.file.filename });
        announce(msg);
        toast(msg);
      }
    }
  }, [files, me, name, t, announce]);
  return null;
}

function FilesPanel({ state, files, onClose }: { state: CallState; files: ChatMessageDto[]; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const me = useUser().moodleUserId;
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const name = state.peer?.name ?? '';

  async function send(file: File) {
    if (!state.peer) return;
    setUploading(file.name);
    try {
      await shareFile(qc, state.peer.moodleUserId, file);
      toast.success(t('calls.fileSent', { file: file.name }));
    } catch (err) {
      toast.error(err instanceof FileTooLargeError ? t('calls.fileTooLarge') : `${t('calls.uploadFailed')} ${errorMessage(t, err)}`);
    } finally {
      setUploading(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <aside id="call-files" aria-labelledby="call-files-title" className="flex max-h-[40dvh] min-h-0 flex-col gap-3 rounded-2xl border border-border p-3 lg:max-h-none lg:w-80">
      <div className="flex items-center gap-2">
        <h3 id="call-files-title" className="flex-1 text-body-sm font-bold">
          {t('calls.filesTitle')}
        </h3>
        <Button variant="ghost" size="sm" onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
      <input ref={inputRef} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => e.target.files?.[0] && void send(e.target.files[0])} />
      <Button variant="secondary" onClick={() => inputRef.current?.click()} disabled={!!uploading} aria-describedby="call-files-hint">
        {uploading ? <Spinner size={18} /> : <Icon icon={Attachment01Icon} size={18} />}
        {uploading ? t('calls.uploading', { file: uploading }) : t('calls.sendFileTo', { name })}
      </Button>
      <p id="call-files-hint" className="text-micro text-muted-foreground">
        {t('calls.filesHint')}
      </p>
      {files.length === 0 ? (
        <p className="text-caption text-muted-foreground">{t('calls.filesEmpty')}</p>
      ) : (
        <ul className="flex min-h-0 flex-col gap-2 overflow-y-auto">
          {files.map((m) => (
            <li key={m.id} className="flex items-center gap-2 rounded-xl bg-muted p-2">
              <Icon icon={File01Icon} className="shrink-0 text-muted-foreground" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body-sm font-semibold">{m.file!.filename}</span>
                <span className="text-micro text-muted-foreground">
                  {m.senderMoodleUserId === me ? t('messages.you') : name} · {formatBytes(m.file!.size)} · {formatTime(m.sentAt)}
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('calls.download', { file: m.file!.filename })}
                title={t('calls.download', { file: m.file!.filename })}
                onClick={() => void saveSharedFile(m.file!.id, m.file!.filename).catch(() => toast.error(t('calls.downloadFailed')))}
              >
                <Icon icon={Download01Icon} />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
