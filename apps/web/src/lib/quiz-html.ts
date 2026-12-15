/**
 * Moodle question HTML (ADR-006). Each quiz page's `html` is rendered by Moodle
 * and contains form controls named q<uniqueid>:<slot>_<field>. We keep those
 * controls (that is how the student answers) but strip everything that could
 * run code or submit anywhere: scripts, on* handlers, <form>, action /
 * formaction, iframes, inline styles, submit buttons.
 *
 * A dedicated DOMPurify instance is used so the hooks of lib/sanitize.ts (for
 * course summaries) and these do not interfere.
 */
import DOMPurify, { type DOMPurify as DOMPurifyInstance } from 'dompurify';
import type { QuizAnswerDto } from '@mc/types';

const ALLOWED_TAGS = [
  'a', 'abbr', 'b', 'br', 'code', 'div', 'em', 'fieldset', 'h3', 'h4', 'h5', 'hr', 'i', 'img', 'input', 'label',
  'legend', 'li', 'ol', 'option', 'p', 'pre', 'select', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody',
  'td', 'textarea', 'th', 'thead', 'tr', 'u', 'ul',
];
const ALLOWED_ATTR = [
  'alt', 'aria-describedby', 'aria-label', 'aria-labelledby', 'checked', 'class', 'colspan', 'cols', 'disabled',
  'for', 'href', 'id', 'lang', 'maxlength', 'multiple', 'name', 'placeholder', 'readonly', 'role', 'rows', 'rowspan',
  'selected', 'size', 'src', 'title', 'type', 'value',
];
/** Input types that would submit, reset or upload: never kept. */
const BLOCKED_INPUT_TYPES = new Set(['submit', 'button', 'image', 'reset', 'file']);

let purifier: DOMPurifyInstance | null = null;
function getPurifier(): DOMPurifyInstance {
  if (purifier) return purifier;
  // A separate instance: hooks registered here stay local to quiz HTML.
  purifier = DOMPurify(window);
  purifier.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName === 'input') {
      const type = ((node as Element).getAttribute?.('type') ?? 'text').toLowerCase();
      if (BLOCKED_INPUT_TYPES.has(type)) node.parentNode?.removeChild(node);
    }
  });
  purifier.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A' && node.getAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
    if (node.tagName === 'IMG' && !node.hasAttribute('alt')) node.setAttribute('alt', '');
  });
  return purifier;
}

/**
 * Moodle chrome we never show: the question info box (state, mark, the
 * "Flag question" checkbox whose image is loaded from the Moodle host) and its
 * post data. The real Moodle 5 markup carries these (checked on the dev stack).
 */
const REMOVE_SELECTORS = ['.info', '.questionflag', '.questionflagpostdata', '.questionflagimage', '.im-controls', '.qtype_multichoice_clearchoice'];

export function sanitizeQuizHtml(html: string | null | undefined): string {
  if (!html) return '';
  const clean = sanitizeRaw(html);
  if (typeof document === 'undefined') return clean;
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  tpl.content.querySelectorAll(REMOVE_SELECTORS.join(',')).forEach((el) => el.remove());
  return tpl.innerHTML;
}

function sanitizeRaw(html: string): string {
  return getPurifier().sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS: ['form', 'script', 'style', 'iframe', 'object', 'embed', 'button', 'link', 'meta'],
    FORBID_ATTR: ['style', 'action', 'formaction', 'onclick', 'onchange', 'oninput', 'onfocus', 'onerror', 'onload'],
    // No custom ALLOWED_URI_REGEXP: DOMPurify validates every non-URI-safe
    // attribute (type, checked…) against it. The default already blocks javascript:.
    // Moodle names (q12:1_answer) are not DOM-clobbering risks; keep them.
    SANITIZE_DOM: false,
  });
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------
const QUESTION_FIELD = /^q\d+:(\d+)_/;

/** A real answer field (not Moodle's hidden :sequencecheck / :flagged bookkeeping). */
export function isAnswerField(name: string | null | undefined): name is string {
  return !!name && QUESTION_FIELD.test(name) && !name.includes('_:');
}

export function slotOf(name: string): number | null {
  const m = QUESTION_FIELD.exec(name);
  return m ? Number(m[1]) : null;
}

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function fields(root: ParentNode): Field[] {
  return Array.from(root.querySelectorAll<Field>('input, select, textarea')).filter((el) => isAnswerField(el.getAttribute('name')));
}

/**
 * Current answers inside `root`, in DOM order. Radios/checkboxes count only
 * when checked (a hidden input of the same name, Moodle's "0" companion for
 * checkboxes, is the default); text, select and textarea count when non-empty.
 */
export function collectAnswers(root: ParentNode): QuizAnswerDto[] {
  const values = new Map<string, string>();
  for (const el of fields(root)) {
    const name = el.getAttribute('name')!;
    if (el instanceof HTMLInputElement) {
      const type = (el.type || 'text').toLowerCase();
      if (type === 'radio' || type === 'checkbox') {
        if (el.checked) values.set(name, el.value);
        continue;
      }
      if (type === 'hidden') {
        if (!values.has(name)) values.set(name, el.value);
        continue;
      }
    }
    if (el.value !== '') values.set(name, el.value);
    else values.delete(name);
  }
  return [...values].map(([name, value]) => ({ name, value }));
}

/** Put saved answers back into the rendered question HTML. */
export function restoreAnswers(root: ParentNode, answers: QuizAnswerDto[]) {
  const byName = new Map(answers.map((a) => [a.name, a.value]));
  for (const el of fields(root)) {
    const name = el.getAttribute('name')!;
    const saved = byName.get(name);
    if (el instanceof HTMLInputElement) {
      const type = (el.type || 'text').toLowerCase();
      if (type === 'radio' || type === 'checkbox') {
        el.checked = saved !== undefined && el.value === saved;
        continue;
      }
      if (type === 'hidden') continue;
    }
    if (saved !== undefined) el.value = saved;
  }
}

/** Answers that belong to one question slot. */
export function answersForSlot(answers: QuizAnswerDto[], slot: number): QuizAnswerDto[] {
  return answers.filter((a) => slotOf(a.name) === slot);
}

/**
 * Has the question in `slot` been answered? Hidden companions ("0") alone
 * don't count: a non-empty value from a visible control is needed. We only
 * have names/values here, so a slot counts as answered when at least one of
 * its answers is non-empty and is not a Moodle checkbox companion "0".
 */
export function isSlotAnswered(answers: QuizAnswerDto[], slot: number): boolean {
  return answersForSlot(answers, slot).some((a) => a.value !== '' && !(/_choice\d+$/.test(a.name) && a.value === '0'));
}

/** Replace one slot's answers with fresh ones (other slots untouched). */
export function mergeSlotAnswers(all: QuizAnswerDto[], slot: number, fresh: QuizAnswerDto[]): QuizAnswerDto[] {
  return [...all.filter((a) => slotOf(a.name) !== slot), ...fresh];
}
