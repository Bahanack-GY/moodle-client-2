/**
 * Starting a conversation (round 3): GET /chat/contacts gives everyone from my
 * courses with their conversationKey, so /messages/<key> works before the first
 * message exists.
 */
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { BubbleChatIcon } from '@hugeicons/core-free-icons';
import type { ChatContactDto } from '@mc/types';
import { useContacts } from '../../api/queries.ts';
import { buttonVariants } from '../../components/ui/button.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { cn } from '../../lib/utils.ts';

/** Thread URL; `name` lets the thread title a brand-new conversation. */
export function conversationPath(key: string, name?: string): string {
  return `/messages/${encodeURIComponent(key)}${name ? `?name=${encodeURIComponent(name)}` : ''}`;
}

/** Other participant of a "dm:<a>:<b>" key. */
export function otherIdFromKey(key: string, myId: number): number | null {
  const m = /^dm:(\d+):(\d+)$/.exec(key);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === myId ? b : a;
}

/** "Écrire à X" link-button. */
export function WriteToLink({
  conversationKey,
  name,
  label,
  className,
  variant = 'secondary',
}: {
  conversationKey: string;
  name: string;
  label?: string;
  className?: string;
  variant?: 'secondary' | 'outline' | 'ghost';
}) {
  const { t } = useTranslation();
  return (
    <Link
      to={conversationPath(conversationKey, name)}
      // A short visible label ("Écrire") still names the person for screen readers.
      aria-label={label ? t('messages.writeTo', { name }) : undefined}
      className={cn(buttonVariants({ variant, size: 'sm' }), className)}
    >
      <Icon icon={BubbleChatIcon} size={18} />
      {label ?? t('messages.writeTo', { name })}
    </Link>
  );
}

/** Teachers of a course (matched on the course short name) the user can write to. */
export function useCourseTeachers(courseShortName: string | null | undefined): ChatContactDto[] {
  const contacts = useContacts(!!courseShortName);
  if (!courseShortName) return [];
  return (contacts.data ?? []).filter((c) => c.isTeacher && c.courses.includes(courseShortName));
}

/** "Écrire à l'enseignant" actions for a course (one per teacher, max 3). */
export function WriteToTeachers({ courseShortName, className }: { courseShortName: string | null | undefined; className?: string }) {
  const teachers = useCourseTeachers(courseShortName);
  if (teachers.length === 0) return null;
  // Real data has several accounts with the same name (test runs): one button
  // per distinct name, so every teacher of the course is reachable.
  const seen = new Set<string>();
  const distinct = teachers.filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)));
  return (
    <div className={cn('flex flex-wrap gap-2', className)}>
      {distinct.slice(0, 3).map((c) => (
        <WriteToLink key={c.moodleUserId} conversationKey={c.conversationKey} name={c.name} variant="outline" />
      ))}
    </div>
  );
}
