import type { TFunction } from 'i18next';
import type { ChatMessageDto } from '@mc/types';
import { formatLongDate, formatShortDate, formatTime, isSameDay } from '../../lib/format.ts';

/** "Aujourd'hui" / "Hier" / "lundi 9 décembre" (spec §5.11 day separators). */
export function dayLabel(t: TFunction, iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (isSameDay(d, now)) return t('common.today');
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (isSameDay(d, y)) return t('common.yesterday');
  return formatLongDate(d, d.getFullYear() !== now.getFullYear());
}

/** Time in the list: HH:MM today, "Hier", else dd/mm. */
export function listTime(t: TFunction, iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (isSameDay(d, now)) return formatTime(d);
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (isSameDay(d, y)) return t('common.yesterday');
  return formatShortDate(d);
}

export interface DayGroup {
  key: string;
  label: string;
  messages: ChatMessageDto[];
}

export function groupByDay(t: TFunction, messages: ChatMessageDto[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const m of messages) {
    const d = new Date(m.sentAt);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.messages.push(m);
    else groups.push({ key, label: dayLabel(t, m.sentAt), messages: [m] });
  }
  return groups;
}
