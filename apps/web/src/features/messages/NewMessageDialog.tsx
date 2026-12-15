/**
 * "Nouveau message": searchable person picker (combobox + listbox).
 * Teachers first with an "Enseignant" badge; course chips tell apart people
 * with the same name. Picking a person opens /messages/<key>.
 */
import { useId, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { PencilEdit02Icon, Search01Icon } from '@hugeicons/core-free-icons';
import type { ChatContactDto } from '@mc/types';
import { useContacts } from '../../api/queries.ts';
import { Button } from '../../components/ui/button.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Avatar, Chip, Skeleton } from '../../components/ui/misc.tsx';
import { Dialog, DialogContent, DialogTrigger } from '../../components/ui/overlay.tsx';
import { ErrorPanel } from '../../components/ui/states.tsx';
import { cn } from '../../lib/utils.ts';
import { conversationPath } from './contacts.tsx';

function normalize(s: string) {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

export function NewMessageButton({ className }: { className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // Warm the contact list so the picker opens with data.
  useContacts();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="primary" className={cn('w-full', className)}>
          <Icon icon={PencilEdit02Icon} size={18} />
          {t('messages.newMessage')}
        </Button>
      </DialogTrigger>
      {open && <PickerContent onDone={() => setOpen(false)} />}
    </Dialog>
  );
}

function PickerContent({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const contacts = useContacts();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();

  const results = useMemo(() => {
    const s = normalize(q.trim());
    const list = contacts.data ?? [];
    return s ? list.filter((c) => normalize(`${c.name} ${c.courses.join(' ')}`).includes(s)) : list;
  }, [contacts.data, q]);

  const pick = (c: ChatContactDto) => {
    onDone();
    // The thread focuses its composer; don't send focus back to "Nouveau message".
    navigate(conversationPath(c.conversationKey, c.name), { state: { focusComposer: true } });
  };

  return (
    <DialogContent
      title={t('messages.pickerTitle')}
      description={t('messages.pickerDescription')}
      size="md"
      onCloseAutoFocus={(e) => {
        if (window.location.pathname.startsWith('/messages/')) e.preventDefault();
      }}
    >
      <div className="relative">
        <label htmlFor={`${listId}-search`} className="sr-only">
          {t('messages.pickerSearch')}
        </label>
        <Icon icon={Search01Icon} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input
          id={`${listId}-search`}
          type="search"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          autoFocus
          placeholder={t('messages.pickerPlaceholder')}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, Math.max(results.length - 1, 0)));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && results[active]) {
              e.preventDefault();
              pick(results[active]);
            }
          }}
          className="h-11 w-full rounded-full border border-border-strong bg-input ps-12 pe-4 text-body-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
      </div>
      {contacts.isPending ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : contacts.isError ? (
        <ErrorPanel error={contacts.error} onRetry={() => void contacts.refetch()} />
      ) : (
        <ul id={listId} role="listbox" aria-label={t('messages.pickerList')} className="-mx-1 flex max-h-[50dvh] flex-col gap-1 overflow-y-auto px-1">
          {results.length === 0 ? (
            <li role="option" aria-selected={false} aria-disabled="true" className="px-3 py-3 text-body-sm text-muted-foreground">
              {(contacts.data ?? []).length === 0 ? t('messages.pickerNone') : t('messages.pickerEmpty', { q: q.trim() })}
            </li>
          ) : (
            results.map((c, i) => (
              <li
                key={c.moodleUserId}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onClick={() => pick(c)}
                onMouseEnter={() => setActive(i)}
                className={cn('flex min-h-14 cursor-pointer items-center gap-3 rounded-xl px-3 py-2', i === active ? 'bg-primary-subtle' : 'hover:bg-muted')}
              >
                <Avatar name={c.name} size={40} />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-body-sm font-bold">{c.name}</span>
                    {c.isTeacher && <Chip tone="primary">{t('messages.teacherBadge')}</Chip>}
                  </span>
                  {c.courses.length > 0 && (
                    <span className="flex flex-wrap gap-1">
                      {c.courses.map((code) => (
                        <Chip key={code} tone="neutral">
                          {code}
                        </Chip>
                      ))}
                    </span>
                  )}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </DialogContent>
  );
}
