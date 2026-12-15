/**
 * Incoming call notice, shown anywhere in the app (ADR-010). A non-modal
 * alertdialog: it takes focus (so screen readers announce it and Tab reaches
 * "Accepter" at once) and gives it back afterwards. Enter/Space only act on
 * the focused button, so a user typing elsewhere can't answer by accident.
 */
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Call02Icon, CallEnd01Icon, Video01Icon, VolumeHighIcon, VolumeOffIcon } from '@hugeicons/core-free-icons';
import { Button } from '../../components/ui/button.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Avatar } from '../../components/ui/misc.tsx';
import { useCalls } from './CallProvider.tsx';

export function IncomingCall() {
  const { t } = useTranslation();
  const calls = useCalls()!;
  const { state } = calls;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => {
      // Give focus back unless the user already moved it (or the call window took it).
      if (document.activeElement === document.body || ref.current?.contains(document.activeElement)) previous?.focus?.();
    };
  }, []);

  if (!state.peer) return null;
  const video = state.media === 'video';
  const title = video ? t('calls.incomingVideo') : t('calls.incomingAudio');
  return (
    <div
      ref={ref}
      role="alertdialog"
      aria-modal="false"
      aria-labelledby="incoming-call-title"
      aria-describedby="incoming-call-desc"
      tabIndex={-1}
      className="fixed inset-x-4 top-4 z-[60] mx-auto flex max-w-md flex-col gap-4 rounded-3xl border border-border bg-popover p-5 text-popover-foreground shadow-raised outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:start-auto sm:end-6 sm:top-6 sm:mx-0 sm:w-[24rem]"
    >
      <div className="flex items-center gap-4">
        <span className="relative">
          <Avatar name={state.peer.name} size={56} />
          <span aria-hidden="true" className="absolute -inset-1 animate-ping rounded-full border-2 border-success motion-reduce:hidden" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 id="incoming-call-title" className="flex items-center gap-2 text-caption font-bold text-success">
            <Icon icon={video ? Video01Icon : Call02Icon} size={16} />
            {title}
          </h2>
          <p id="incoming-call-desc" className="truncate text-subsection">
            {t('calls.incomingFrom', { name: state.peer.name })}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-pressed={calls.ringtoneMuted}
          aria-label={calls.ringtoneMuted ? t('calls.unmuteRingtone') : t('calls.muteRingtone')}
          title={calls.ringtoneMuted ? t('calls.unmuteRingtone') : t('calls.muteRingtone')}
          onClick={() => calls.setRingtoneMuted(!calls.ringtoneMuted)}
        >
          <Icon icon={calls.ringtoneMuted ? VolumeOffIcon : VolumeHighIcon} />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Button variant="destructive" size="lg" onClick={calls.decline} disabled={state.phase !== 'incoming'}>
          <Icon icon={CallEnd01Icon} />
          {t('calls.decline')}
        </Button>
        <Button size="lg" onClick={calls.accept} disabled={state.phase !== 'incoming'} className="bg-success text-success-foreground hover:bg-success hover:opacity-90">
          <Icon icon={video ? Video01Icon : Call02Icon} />
          {t('calls.accept')}
        </Button>
      </div>
    </div>
  );
}
