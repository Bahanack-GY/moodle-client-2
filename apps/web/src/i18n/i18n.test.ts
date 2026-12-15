import { describe, expect, it } from 'vitest';
import fr from './fr/index.ts';
import en from './en/index.ts';

type Tree = { [k: string]: string | Tree };

function leaves(obj: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(key, v);
    else for (const [kk, vv] of leaves(v, key)) out.set(kk, vv);
  }
  return out;
}

const frKeys = leaves(fr as unknown as Tree);
const enKeys = leaves(en as unknown as Tree);

describe('i18n catalogues', () => {
  it('fr and en have exactly the same keys', () => {
    const missingInEn = [...frKeys.keys()].filter((k) => !enKeys.has(k));
    const extraInEn = [...enKeys.keys()].filter((k) => !frKeys.has(k));
    expect(missingInEn, 'missing in en').toEqual([]);
    expect(extraInEn, 'only in en').toEqual([]);
    expect(frKeys.size).toBeGreaterThan(300);
  });

  it('no empty or TODO strings', () => {
    for (const [lang, map] of [['fr', frKeys], ['en', enKeys]] as const) {
      for (const [k, v] of map) {
        expect(v.trim(), `${lang}:${k}`).not.toBe('');
        expect(v, `${lang}:${k}`).not.toMatch(/\bTODO\b/);
      }
    }
  });

  it('same interpolation variables in both languages', () => {
    const vars = (s: string) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
    for (const [k, v] of frKeys) {
      expect(vars(enKeys.get(k) ?? ''), k).toEqual(vars(v));
    }
  });

  it('French typography: narrow no-break space before ? ! ; and no-break space before :', () => {
    for (const [k, v] of frKeys) {
      // ignore URLs / {{vars}} / "Ctrl+K"
      const text = v.replace(/\{\{[^}]+\}\}/g, '').replace(/https?:\/\/\S+/g, '');
      expect(text, k).not.toMatch(/[^\s  ][?!;]/);
      expect(text, k).not.toMatch(/ [?!;:]/); // plain space before punctuation
    }
  });

  it('no emoji in UI copy', () => {
    for (const map of [frKeys, enKeys]) for (const [k, v] of map) expect(v, k).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
