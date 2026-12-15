import i18n from '../i18n/index.ts';

/** BCP-47 locale for Intl, from the current UI language. */
export function locale(): string {
  return i18n.language?.startsWith('en') ? 'en-GB' : 'fr-FR';
}

function toDate(d: string | number | Date): Date {
  return d instanceof Date ? d : new Date(d);
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** 14:05 (24h, local). */
export function formatTime(d: string | number | Date): string {
  return new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit', hour12: false }).format(toDate(d));
}

/** 12/12 */
export function formatShortDate(d: string | number | Date): string {
  return new Intl.DateTimeFormat(locale(), { day: '2-digit', month: '2-digit' }).format(toDate(d));
}

/** lundi 16 décembre */
export function formatLongDate(d: string | number | Date, withYear = false): string {
  return new Intl.DateTimeFormat(locale(), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(toDate(d));
}

/** 16 déc. 2026 */
export function formatMediumDate(d: string | number | Date): string {
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(toDate(d));
}

/** DÉC (month chip) */
export function formatMonthShort(d: string | number | Date): string {
  return new Intl.DateTimeFormat(locale(), { month: 'short' })
    .format(toDate(d))
    .replace('.', '')
    .toUpperCase();
}

export function formatMonthYear(d: string | number | Date): string {
  const s = new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(toDate(d));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Decimal with the locale separator: 15,5 */
export function formatNumber(n: number, maxFractionDigits = 2): string {
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: maxFractionDigits }).format(n);
}

export function formatPercent(n: number): string {
  // Intl gives "64 %" with a narrow no-break space in fr.
  return new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(n / 100);
}

/** 2,4 Mo / 2.4 MB */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '';
  const fr = !locale().startsWith('en');
  const units = fr ? ['o', 'Ko', 'Mo', 'Go'] : ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${formatNumber(v, v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Parse a user-typed decimal accepting "15,5" and "15.5". NaN if invalid. */
export function parseDecimal(s: string): number {
  const t = s.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return Number.NaN;
  return Number(t);
}

/** Whole days from now until `d` (negative when past). */
export function daysUntil(d: string | number | Date, now: Date = new Date()): number {
  const ms = toDate(d).getTime() - now.getTime();
  return Math.ceil(ms / 86_400_000);
}

export function hoursUntil(d: string | number | Date, now: Date = new Date()): number {
  return (toDate(d).getTime() - now.getTime()) / 3_600_000;
}
