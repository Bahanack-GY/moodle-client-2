/**
 * Course "Participants" tab: who is in the course (Moodle enrolments, mirrored,
 * so it also works offline on the desktop). Everyone sees names and roles and
 * can write to a person; e-mail addresses are only shown to the teachers.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mail01Icon, UserGroupIcon } from '@hugeicons/core-free-icons';
import { dmConversationKey } from '@mc/types';
import { useCourseParticipants } from '../../api/queries.ts';
import { useUser } from '../../auth/AuthProvider.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Avatar, Chip, Panel, Segmented, Skeleton } from '../../components/ui/misc.tsx';
import { EmptyState, ErrorPanel } from '../../components/ui/states.tsx';
import { WriteToLink } from '../messages/contacts.tsx';
import { SearchInput } from './SearchInput.tsx';

type Filter = 'all' | 'TEACHER' | 'STUDENT';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function ParticipantsTab({ courseId }: { courseId: string }) {
  const { t } = useTranslation();
  const me = useUser();
  const q = useCourseParticipants(courseId);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');

  const people = useMemo(() => q.data ?? [], [q.data]);
  const teachers = people.filter((p) => p.role === 'TEACHER').length;
  const students = people.length - teachers;
  const term = fold(search.trim());
  const shown = people.filter(
    (p) => (filter === 'all' || p.role === filter) && (!term || fold(p.name).includes(term) || (p.email && fold(p.email).includes(term))),
  );

  if (q.isPending) {
    return (
      <Panel className="flex flex-col gap-2" aria-busy="true">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-14" />
        ))}
      </Panel>
    );
  }
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;
  if (people.length === 0) {
    return (
      <Panel>
        <EmptyState icon={UserGroupIcon} title={t('courses.participants.empty')} />
      </Panel>
    );
  }

  return (
    <Panel aria-labelledby="participants-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="participants-title" className="text-section">
          {t('courses.participants.title')}
        </h2>
        <p className="text-body-sm text-muted-foreground">
          {t('courses.participants.teachers', { count: teachers })} · {t('courses.participants.students', { count: students })}
        </p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Segmented<Filter>
          label={t('courses.participants.filterLabel')}
          value={filter}
          onChange={setFilter}
          className="grid grid-cols-3 rounded-2xl sm:inline-flex"
          options={[
            { value: 'all', label: t('courses.participants.filterAll', { count: people.length }) },
            { value: 'TEACHER', label: t('courses.participants.filterTeachers', { count: teachers }) },
            { value: 'STUDENT', label: t('courses.participants.filterStudents', { count: students }) },
          ]}
        />
        <SearchInput
          label={t('courses.participants.search')}
          placeholder={t('courses.participants.searchPlaceholder')}
          value={search}
          onChange={setSearch}
          className="w-full sm:w-72"
        />
      </div>

      {shown.length === 0 ? (
        <p className="py-2 text-body-sm text-muted-foreground">{t('courses.participants.noMatch')}</p>
      ) : (
        // A whole class scrolls inside the panel, not the page.
        <ul
          aria-label={t('courses.participants.listLabel')}
          tabIndex={0}
          className="-mx-1 flex max-h-[36rem] flex-col divide-y divide-border overflow-y-auto overscroll-contain px-1"
        >
          {shown.map((p) => (
            <li key={p.moodleUserId} className="flex min-h-16 flex-wrap items-center gap-3 py-2">
              <Avatar name={p.name} size={40} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-body font-semibold">{p.name}</span>
                  {p.isMe && <Chip tone="neutral">{t('courses.participants.me')}</Chip>}
                </span>
                {p.email && (
                  <span className="inline-flex min-w-0 items-center gap-1 text-caption text-muted-foreground">
                    <Icon icon={Mail01Icon} size={14} className="shrink-0" />
                    <span className="truncate">{p.email}</span>
                  </span>
                )}
              </span>
              <Chip tone={p.role === 'TEACHER' ? 'primary' : 'neutral'}>{t(`common.role.${p.role}`)}</Chip>
              {!p.isMe && (
                <WriteToLink
                  conversationKey={dmConversationKey(me.moodleUserId, p.moodleUserId)}
                  name={p.name}
                  label={t('courses.participants.write')}
                  variant="ghost"
                  className="shrink-0"
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
