/**
 * One direct-message thread: role="log" message list with day separators,
 * delivery status under my bubbles (text always present), and the composer.
 * No realtime in Phase 2: the thread is polled every 5 s.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ChatMessageDto } from '@mc/types';
import {
  AlertCircleIcon,
  ArrowLeft01Icon,
  Clock01Icon,
  SentIcon,
  Tick02Icon,
  WifiOff01Icon,
} from '@hugeicons/core-free-icons';
import type { ConversationView } from '../../api/types.ts';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Avatar, Skeleton } from '../../components/ui/misc.tsx';
import { ErrorPanel } from '../../components/ui/states.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { formatTime } from '../../lib/format.ts';
import { cn, uuid } from '../../lib/utils.ts';
import { groupByDay } from './chat-utils.ts';
import { AttachButton, CallButtons, CallLogLine, FileMessageBody } from '../calls/ChatExtras.tsx';

type Delivery = 'sending' | 'pending' | 'sent' | 'failed';

interface Outgoing {
  tempId: string;
  body: string;
  sentAt: string;
  status: 'sending' | 'failed';
}

function deliveryOf(m: ChatMessageDto): Delivery {
  if (m.sync === 'conflict') return 'failed';
  return m.sync === 'pending' ? 'pending' : 'sent';
}

function DeliveryStatus({ status, time, onRetry }: { status: Delivery; time: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  const icon = status === 'pending' ? Clock01Icon : status === 'sent' ? Tick02Icon : status === 'failed' ? AlertCircleIcon : null;
  return (
    <p className={cn('mt-1 flex items-center justify-end gap-1 text-micro font-semibold', status === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>
      {status === 'sending' ? <Spinner size={14} /> : icon && <Icon icon={icon} size={14} />}
      <span>{t(`messages.status.${status}`)}</span>
      {status === 'failed' && onRetry && (
        <>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={onRetry}
            aria-label={t('messages.status.retryLabel')}
            className="min-h-11 rounded-md px-1 font-bold underline underline-offset-2 hover:no-underline"
          >
            {t('messages.status.retry')}
          </button>
        </>
      )}
      <span aria-hidden="true">·</span>
      <time dateTime={time} className="tabular-nums">
        {formatTime(time)}
      </time>
    </p>
  );
}

function Bubble({ mine, children, name }: { mine: boolean; children: React.ReactNode; name: string }) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        'max-w-[85%] rounded-2xl px-4 py-2.5 text-body break-words whitespace-pre-wrap sm:max-w-[70%]',
        mine ? 'ms-auto rounded-ee-[6px] bg-primary text-primary-foreground' : 'me-auto rounded-es-[6px] bg-muted text-foreground',
      )}
    >
      <span className="sr-only">{mine ? `${t('messages.you')} : ` : `${name} : `}</span>
      {children}
    </div>
  );
}

export function Thread({ conversation, myId }: { conversation: ConversationView; myId: number }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { state: sync, announce } = useSync();
  const key = conversation.key;
  const peer = useMemo(() => ({ moodleUserId: conversation.otherMoodleUserId, name: conversation.otherName }), [conversation.otherMoodleUserId, conversation.otherName]);
  const messages = useQuery({
    queryKey: qk.messages(key),
    queryFn: () => endpoints.messages(key),
    refetchInterval: 5000,
    staleTime: 0,
  });
  // Loading the thread marks it read on the server: refresh the unread badges
  // when this conversation had unread messages (nav, list, "À faire").
  const hadUnread = (conversation.unreadCount ?? 0) > 0;
  useEffect(() => {
    if (messages.isSuccess && hadUnread) void qc.invalidateQueries({ queryKey: qk.conversations });
  }, [messages.isSuccess, messages.dataUpdatedAt, hadUnread, qc]);
  const [outbox, setOutbox] = useState<Outgoing[]>([]);
  const [text, setText] = useState('');
  const logRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  // A brand-new conversation, or one just picked in "Nouveau message": the
  // composer is ready to type in.
  const location = useLocation();
  const wantsFocus = !conversation.lastMessage || (location.state as { focusComposer?: boolean } | null)?.focusComposer === true;
  useEffect(() => {
    if (wantsFocus) taRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.key]);

  // Opening the thread marks it read on the server: refresh the unread badges once.
  const refreshedList = useRef(false);
  useEffect(() => {
    if (messages.isSuccess && !refreshedList.current) {
      refreshedList.current = true;
      void qc.invalidateQueries({ queryKey: qk.conversations });
    }
  }, [messages.isSuccess, qc]);

  // Announce "N messages envoyés" once per batch when pending ones get delivered.
  const lastSync = useRef<Map<string, ChatMessageDto['sync']>>(new Map());
  useEffect(() => {
    if (!messages.data) return;
    let delivered = 0;
    for (const m of messages.data) {
      if (m.senderMoodleUserId !== myId) continue;
      const prev = lastSync.current.get(m.id);
      if (prev === 'pending' && m.sync === 'synced') delivered += 1;
      lastSync.current.set(m.id, m.sync);
    }
    if (delivered > 0) {
      announce(t('messages.sentAnnounce', { count: delivered }));
      void qc.invalidateQueries({ queryKey: qk.conversations });
    }
  }, [messages.data, myId, announce, t, qc]);

  const all = messages.data ?? [];
  const groups = useMemo(() => groupByDay(t, all), [t, all]);
  const count = all.length + outbox.length;

  // Keep the newest message in view.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count, messages.isSuccess]);

  async function post(o: Outgoing) {
    try {
      const msg = await endpoints.sendMessage({ recipientMoodleUserId: conversation.otherMoodleUserId, body: o.body });
      lastSync.current.set(msg.id, msg.sync);
      qc.setQueryData<ChatMessageDto[]>(qk.messages(key), (old) => [...(old ?? []), msg]);
      setOutbox((list) => list.filter((x) => x.tempId !== o.tempId));
      void qc.invalidateQueries({ queryKey: qk.chatAll });
    } catch {
      setOutbox((list) => list.map((x) => (x.tempId === o.tempId ? { ...x, status: 'failed' } : x)));
    }
  }

  function send() {
    const body = text.trim();
    if (!body) return;
    const o: Outgoing = { tempId: uuid(), body, sentAt: new Date().toISOString(), status: 'sending' };
    setOutbox((list) => [...list, o]);
    setText('');
    requestAnimationFrame(() => resize());
    void post(o);
  }

  function retry(o: Outgoing) {
    const next = { ...o, status: 'sending' as const };
    setOutbox((list) => list.map((x) => (x.tempId === o.tempId ? next : x)));
    void post(next);
  }

  function resize() {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    // 1–6 lines: 24px line height + 24px vertical padding + 2px border.
    ta.style.height = `${Math.min(ta.scrollHeight + 2, 6 * 24 + 26)}px`;
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  return (
    <section aria-labelledby="thread-title" className="flex min-h-0 flex-1 flex-col rounded-3xl bg-card dark:border dark:border-border">
      <header className="flex items-center gap-3 border-b border-border px-3 py-3 sm:px-5">
        <Link
          to="/messages"
          aria-label={t('messages.back')}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-muted lg:hidden"
        >
          <Icon icon={ArrowLeft01Icon} />
        </Link>
        <Avatar name={conversation.otherName} size={40} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 id="thread-title" className="truncate text-subsection">
            {conversation.otherName}
          </h2>
          <p className="truncate text-caption text-muted-foreground">{t('messages.direct')}</p>
        </div>
        <CallButtons peer={peer} />
      </header>

      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label={t('messages.threadLabel', { name: conversation.otherName })}
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 py-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
      >
        {messages.isPending ? (
          <div className="flex flex-col gap-3" aria-hidden="true">
            <Skeleton className="h-12 w-2/3" />
            <Skeleton className="ms-auto h-12 w-1/2" />
            <Skeleton className="h-16 w-3/5" />
          </div>
        ) : messages.isError ? (
          <ErrorPanel error={messages.error} onRetry={() => void messages.refetch()} />
        ) : all.length === 0 && outbox.length === 0 ? (
          <div className="m-auto flex max-w-sm flex-col items-center gap-2 text-center">
            <p className="text-body-sm font-semibold">{t('messages.emptyThread')}</p>
            <p className="text-body-sm text-muted-foreground">{t('messages.newThreadHint', { name: conversation.otherName })}</p>
          </div>
        ) : (
          <>
            {groups.map((g) => (
              <div key={g.key} className="flex flex-col gap-1">
                <p className="my-3 flex items-center gap-3 text-micro font-bold text-muted-foreground">
                  <span aria-hidden="true" className="h-px flex-1 bg-border" />
                  <span className="first-letter:uppercase">{g.label}</span>
                  <span aria-hidden="true" className="h-px flex-1 bg-border" />
                </p>
                {g.messages.map((m) => {
                  const mine = m.senderMoodleUserId === myId;
                  if (m.kind === 'call' && m.call) return <CallLogLine key={m.id} message={m} myId={myId} peer={peer} />;
                  return (
                    <div key={m.id} className="mb-2 flex flex-col">
                      <Bubble mine={mine} name={conversation.otherName}>
                        {m.kind === 'file' && m.file ? <FileMessageBody message={m} mine={mine} /> : m.body}
                      </Bubble>
                      {mine ? (
                        <DeliveryStatus status={deliveryOf(m)} time={m.sentAt} />
                      ) : (
                        <time dateTime={m.sentAt} className="mt-1 text-micro text-muted-foreground tabular-nums">
                          {formatTime(m.sentAt)}
                        </time>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            {outbox.map((o) => (
              <div key={o.tempId} className="mb-2 flex flex-col">
                <Bubble mine name={conversation.otherName}>
                  {o.body}
                </Bubble>
                <DeliveryStatus status={o.status} time={o.sentAt} onRetry={o.status === 'failed' ? () => retry(o) : undefined} />
              </div>
            ))}
          </>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-border p-3 sm:p-4">
        {sync.phase === 'offline' && (
          <p className="flex items-start gap-2 rounded-xl bg-offline-subtle px-3 py-2 text-caption font-semibold text-offline">
            <Icon icon={WifiOff01Icon} size={18} className="mt-px shrink-0" />
            {t('messages.offlineHint')}
          </p>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <AttachButton peer={peer} />
          <label htmlFor="chat-composer" className="sr-only">
            {t('messages.composerLabel', { name: conversation.otherName })}
          </label>
          <textarea
            ref={taRef}
            id="chat-composer"
            rows={1}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              resize();
            }}
            onKeyDown={onKeyDown}
            placeholder={t('messages.placeholder')}
            aria-describedby="chat-composer-hint"
            className="max-h-[10.25rem] min-h-11 flex-1 resize-none rounded-2xl border border-border-strong bg-input px-4 py-2.5 text-body leading-6 text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          />
          <button
            type="submit"
            aria-label={t('messages.send')}
            disabled={!text.trim()}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Icon icon={SentIcon} />
          </button>
        </form>
        <p id="chat-composer-hint" className="sr-only">
          {t('messages.composerHint')}
        </p>
      </div>
    </section>
  );
}
