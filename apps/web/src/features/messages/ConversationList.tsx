import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BubbleChatIcon, Search01Icon } from '@hugeicons/core-free-icons';
import type { ConversationView } from '../../api/types.ts';
import { Icon } from '../../components/ui/icon.tsx';
import { Avatar, CountBadge, Skeleton } from '../../components/ui/misc.tsx';
import { EmptyState, ErrorPanel } from '../../components/ui/states.tsx';
import { cn } from '../../lib/utils.ts';
import { listTime } from './chat-utils.ts';
import { callLogText } from '../calls/ChatExtras.tsx';
import { NewMessageButton } from './NewMessageDialog.tsx';

export function ConversationList({
  conversations,
  isPending,
  error,
  onRetry,
  activeKey,
  myId,
}: {
  conversations: ConversationView[] | undefined;
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  activeKey: string | null;
  myId: number;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = conversations ?? [];
    return s ? list.filter((c) => c.otherName.toLowerCase().includes(s) || (c.lastMessage?.body ?? '').toLowerCase().includes(s)) : list;
  }, [conversations, q]);

  return (
    <section aria-labelledby="conv-list-title" className="flex min-h-0 flex-col gap-3 rounded-3xl bg-card p-4 dark:border dark:border-border">
      <h2 id="conv-list-title" className="sr-only">
        {t('messages.listLabel')}
      </h2>
      <NewMessageButton />
      <div className="relative">
        <label htmlFor="conv-search" className="sr-only">
          {t('messages.searchLabel')}
        </label>
        <Icon icon={Search01Icon} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          id="conv-search"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('messages.searchPlaceholder')}
          className="min-h-11 w-full rounded-full border border-border-strong bg-input ps-12 pe-4 text-body-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
      </div>

      {isPending ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 p-2">
              <Skeleton className="size-10 rounded-full" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-3.5 w-1/2" />
                <Skeleton className="h-3 w-4/5" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <ErrorPanel error={error} onRetry={onRetry} />
      ) : (conversations ?? []).length === 0 ? (
        <EmptyState icon={BubbleChatIcon} title={t('messages.empty')} body={t('messages.emptyBody')} />
      ) : filtered.length === 0 ? (
        <p className="px-2 py-4 text-body-sm text-muted-foreground">{t('messages.noSearchResults', { q: q.trim() })}</p>
      ) : (
        <ul className="-mx-1 flex min-h-0 flex-col gap-1 overflow-y-auto px-1">
          {filtered.map((c) => {
            const active = c.key === activeKey;
            const unread = c.unreadCount ?? 0;
            const last = c.lastMessage;
            const preview = !last
              ? ''
              : last.kind === 'call' && last.call
                ? callLogText(t, last, myId).text // call lines read from my side ("manqué" / "sans réponse")
                : last.senderMoodleUserId === myId
                  ? t('messages.youPrefix', { text: last.body })
                  : last.body;
            return (
              <li key={c.key}>
                <Link
                  to={`/messages/${encodeURIComponent(c.key)}`}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-16 items-center gap-3 rounded-xl px-2 py-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                    active ? 'bg-primary-subtle text-primary-subtle-foreground' : 'hover:bg-muted',
                  )}
                >
                  <Avatar name={c.otherName} size={40} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={cn('truncate text-body font-bold', active ? '' : 'text-foreground')}>{c.otherName}</span>
                      {last && <span className="shrink-0 text-micro font-semibold text-muted-foreground tabular-nums">{listTime(t, last.sentAt)}</span>}
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <span className={cn('truncate text-caption', unread ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{preview}</span>
                      {unread > 0 && (
                        <>
                          <CountBadge count={unread} />
                          <span className="sr-only">{t('messages.unread', { count: unread })}</span>
                        </>
                      )}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
