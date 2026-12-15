/**
 * Messages (spec §5.11). Desktop: conversation list (320px) + thread.
 * Below lg: list → thread navigation (the thread has a back button).
 */
import { useMemo } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BubbleChatIcon } from '@hugeicons/core-free-icons';
import { useContacts, useConversations } from '../../api/queries.ts';
import type { ConversationView } from '../../api/types.ts';
import { otherIdFromKey } from './contacts.tsx';
import { useUser } from '../../auth/AuthProvider.tsx';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Skeleton } from '../../components/ui/misc.tsx';
import { cn } from '../../lib/utils.ts';
import { ConversationList } from './ConversationList.tsx';
import { Thread } from './Thread.tsx';

export function MessagesPage() {
  const { t } = useTranslation();
  const user = useUser();
  const params = useParams();
  const key = params.conversationKey ? decodeURIComponent(params.conversationKey) : null;
  const [search] = useSearchParams();
  const conversations = useConversations();
  const existing = key ? conversations.data?.find((c) => c.key === key) : undefined;
  // A key with no conversation yet (new message to a contact): build an empty one.
  const contacts = useContacts(!!key && conversations.isSuccess && !existing);
  const active = useMemo<ConversationView | undefined>(() => {
    if (!key || existing) return existing;
    if (!conversations.isSuccess) return undefined;
    const contact = contacts.data?.find((c) => c.conversationKey === key);
    const otherId = contact?.moodleUserId ?? otherIdFromKey(key, user.moodleUserId);
    const name = contact?.name ?? search.get('name');
    if (otherId == null || !name) return undefined;
    return { key, otherMoodleUserId: otherId, otherName: name, lastMessage: null, unreadCount: 0 };
  }, [key, existing, conversations.isSuccess, contacts.data, search, user.moodleUserId]);
  usePageTitle(active ? `${t('messages.title')} · ${active.otherName}` : t('messages.title'));

  return (
    <div className="grid h-[calc(100dvh-7.5rem)] min-h-[28rem] grid-cols-1 gap-5 md:h-[calc(100dvh-8.75rem)] lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div className={cn('min-h-0', key ? 'hidden lg:flex' : 'flex', 'flex-col')}>
        <ConversationList
          conversations={conversations.data}
          isPending={conversations.isPending}
          error={conversations.isError ? conversations.error : null}
          onRetry={() => void conversations.refetch()}
          activeKey={key}
          myId={user.moodleUserId}
        />
      </div>
      <div className={cn('min-h-0 flex-col', key ? 'flex' : 'hidden lg:flex')}>
        {active ? (
          <Thread key={active.key} conversation={active} myId={user.moodleUserId} />
        ) : key && (conversations.isPending || contacts.isPending) ? (
          <Skeleton className="flex-1 rounded-3xl" />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-3xl bg-card p-6 text-center dark:border dark:border-border">
            <span className="flex size-20 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Icon icon={BubbleChatIcon} size={40} />
            </span>
            <p className="max-w-xs text-body-sm text-muted-foreground">{t('messages.selectConversation')}</p>
          </div>
        )}
      </div>
    </div>
  );
}
