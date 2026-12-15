import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { MoodlePersonDto } from '@mc/types';
import { Add01Icon, Search01Icon, Tick02Icon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Button } from '../../components/ui/button.tsx';
import { TextField } from '../../components/ui/field.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Avatar } from '../../components/ui/misc.tsx';
import { AdminError } from './shared.tsx';

/**
 * Search the whole Moodle site for people (≥ 2 characters, debounced) and pick
 * one. People in `exclude` are shown as already added.
 */
export function PeopleSearch({
  label,
  exclude,
  onPick,
  busyId,
}: {
  label: string;
  exclude: ReadonlySet<number>;
  onPick: (p: MoodlePersonDto) => void;
  /** Person whose pick is being saved (shows a spinner on that row). */
  busyId?: number | null;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setTerm(text.trim()), 250);
    return () => clearTimeout(id);
  }, [text]);

  const enabled = term.length >= 2;
  const q = useQuery({ queryKey: qk.admin(`people:${term.toLowerCase()}`), queryFn: () => endpoints.admin.searchPeople(term), enabled, staleTime: 30_000 });
  const people = q.data ?? [];

  return (
    <div className="flex flex-col gap-2">
      <TextField
        label={label}
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        // Inside a form (create course): Enter searches, it doesn't submit.
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            setTerm(text.trim());
          }
        }}
        placeholder={t('admin.people.placeholder')}
        autoComplete="off"
        spellCheck={false}
        trailing={
          <span className="inline-flex size-11 items-center justify-center text-muted-foreground">
            {enabled && q.isFetching ? <Spinner size={18} /> : <Icon icon={Search01Icon} size={18} />}
          </span>
        }
      />
      {!enabled ? (
        <p className="text-caption text-muted-foreground">{t('admin.people.hint')}</p>
      ) : q.isError ? (
        <AdminError error={q.error} />
      ) : q.isPending ? null : people.length === 0 ? (
        <p role="status" className="text-caption text-muted-foreground">
          {t('admin.people.none', { q: term })}
        </p>
      ) : (
        <ul aria-label={t('admin.people.results')} className="flex max-h-64 flex-col overflow-y-auto rounded-xl border border-border">
          {people.map((p) => {
            const added = exclude.has(p.moodleUserId);
            return (
              <li key={p.moodleUserId} className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0">
                <Avatar name={p.name} size={32} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body-sm font-semibold">{p.name}</span>
                  <span className="truncate text-caption text-muted-foreground">
                    {p.username}
                    {p.email ? ` · ${p.email}` : ''}
                  </span>
                </div>
                {added ? (
                  <span className="inline-flex items-center gap-1 text-caption font-semibold text-success">
                    <Icon icon={Tick02Icon} size={16} />
                    {t('admin.people.added')}
                  </span>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyId != null}
                    aria-busy={busyId === p.moodleUserId || undefined}
                    aria-label={t('admin.people.addName', { name: p.name })}
                    onClick={() => onPick(p)}
                  >
                    {busyId === p.moodleUserId ? <Spinner size={16} /> : <Icon icon={Add01Icon} size={16} />}
                    {t('admin.people.add')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
