import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Teach tailwind-merge our custom font-size tokens so `text-caption` and
// `text-muted-foreground` are not treated as the same group.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [
        { text: ['display', 'title', 'hero', 'stat', 'section', 'subsection', 'body', 'body-sm', 'caption', 'micro'] },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const TINTS = ['violet', 'blue', 'green', 'orange', 'teal', 'pink'] as const;
export type Tint = (typeof TINTS)[number];

/** Stable hash -> tint, so a course/person keeps its colour everywhere. */
export function tintFor(id: string): Tint {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return TINTS[h % TINTS.length]!;
}

/** Literal class names so Tailwind's scanner sees every tint utility. */
export const TINT_CLASSES: Record<Tint, { bg: string; text: string; fill: string; border: string }> = {
  violet: { bg: 'bg-tint-violet', text: 'text-tint-violet-strong', fill: 'bg-tint-violet-strong', border: 'border-tint-violet-strong' },
  blue: { bg: 'bg-tint-blue', text: 'text-tint-blue-strong', fill: 'bg-tint-blue-strong', border: 'border-tint-blue-strong' },
  green: { bg: 'bg-tint-green', text: 'text-tint-green-strong', fill: 'bg-tint-green-strong', border: 'border-tint-green-strong' },
  orange: { bg: 'bg-tint-orange', text: 'text-tint-orange-strong', fill: 'bg-tint-orange-strong', border: 'border-tint-orange-strong' },
  teal: { bg: 'bg-tint-teal', text: 'text-tint-teal-strong', fill: 'bg-tint-teal-strong', border: 'border-tint-teal-strong' },
  pink: { bg: 'bg-tint-pink', text: 'text-tint-pink-strong', fill: 'bg-tint-pink-strong', border: 'border-tint-pink-strong' },
};

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]![0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? '') : '';
  return (first + last).toUpperCase();
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
