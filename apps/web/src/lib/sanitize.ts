import DOMPurify from 'dompurify';

/**
 * Moodle HTML (course summaries, section summaries, assignment intros, event
 * descriptions) is untrusted. Everything rendered with dangerouslySetInnerHTML
 * MUST go through this function.
 */
const ALLOWED_TAGS = [
  'a', 'abbr', 'b', 'blockquote', 'br', 'code', 'em', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol',
  'p', 'pre', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul',
];
const ALLOWED_ATTR = ['href', 'title', 'alt', 'src', 'width', 'height', 'colspan', 'rowspan', 'lang'];

let hooked = false;
function ensureHooks() {
  if (hooked) return;
  hooked = true;
  // External links open in a new tab without giving it access to this window.
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    // Images: drop the ones whose src was stripped (broken), and make the rest
    // decorative unless Moodle gave them an alt text.
    if (node.tagName === 'IMG') {
      const src = node.getAttribute('src') ?? '';
      if (!src || !/^(?:https?:|data:image\/|\/)/i.test(src)) {
        node.parentNode?.removeChild(node);
        return;
      }
      if (!node.hasAttribute('alt')) node.setAttribute('alt', '');
    }
    if (node.tagName === 'A' && node.getAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

export function sanitizeHtml(html: string | null | undefined): string {
  if (!html) return '';
  ensureHooks();
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: [...ALLOWED_ATTR, 'target', 'rel'],
    FORBID_ATTR: ['style', 'class', 'id'],
  });
}

/** Plain text from Moodle HTML (for previews / aria). */
export function htmlToText(html: string | null | undefined): string {
  const clean = sanitizeHtml(html);
  if (typeof document === 'undefined') return clean.replace(/<[^>]+>/g, ' ');
  const div = document.createElement('div');
  div.innerHTML = clean;
  return (div.textContent ?? '').replace(/\s+/g, ' ').trim();
}
