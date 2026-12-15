#!/usr/bin/env node
// Tweak T3: no gradients anywhere. Fails (exit 1) when apps/web/src contains a
// CSS *-gradient() function or a Tailwind gradient utility (bg-linear-*,
// bg-radial-*, bg-conic-*, and the v3 names bg-gradient-* / from-* via-* are
// covered by "gradient(" / "bg-gradient").
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../src', import.meta.url));
const PATTERNS = [/gradient\(/i, /\bbg-linear/, /\bbg-radial/, /\bbg-conic/, /\bbg-gradient/];
const EXT = /\.(tsx?|jsx?|css|html|svg|mjs)$/;
// This script's own patterns live outside src, so no self-match.

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (EXT.test(name)) out.push(p);
  }
  return out;
}

const hits = [];
for (const file of walk(root)) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const re of PATTERNS) {
      if (re.test(line)) hits.push(`${relative(process.cwd(), file)}:${i + 1}: ${line.trim()}`);
    }
  });
}

if (hits.length) {
  console.error(`✗ Gradients are banned (spec T3). ${hits.length} hit(s):\n${hits.join('\n')}`);
  process.exit(1);
}
console.log('✓ No gradients found in apps/web/src');
