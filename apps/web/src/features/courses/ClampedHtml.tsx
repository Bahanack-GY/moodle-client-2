import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button.tsx';
import { sanitizeHtml } from '../../lib/sanitize.ts';
import { cn } from '../../lib/utils.ts';

/**
 * After sanitising, drop images whose src was stripped (e.g. `<img src=x
 * onerror=…>`) and give the rest an empty alt when Moodle sent none, so the
 * rendered HTML never has an unlabelled image.
 */
function tidyImages(clean: string): string {
  if (!clean.includes('<img') || typeof document === 'undefined') return clean;
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  tpl.content.querySelectorAll('img').forEach((img) => {
    if (!img.getAttribute('src')) img.remove();
    else if (!img.hasAttribute('alt')) img.setAttribute('alt', '');
  });
  return tpl.innerHTML;
}

/**
 * Sanitised Moodle HTML clamped to 3 lines, with "Lire plus" shown only when
 * the text really overflows (measured, not guessed).
 */
export function ClampedHtml({ html, className }: { html: string | null | undefined; className?: string }) {
  const { t } = useTranslation();
  const clean = useMemo(() => tidyImages(sanitizeHtml(html)), [html]);
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const check = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [clean, expanded]);

  if (!clean) return null;
  return (
    <div>
      <div ref={ref} className={cn('prose-moodle', className, !expanded && 'line-clamp-3')} dangerouslySetInnerHTML={{ __html: clean }} />
      {(overflows || expanded) && (
        <Button variant="link" className="mt-1 text-body-sm" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
          {expanded ? t('common.readLess') : t('common.readMore')}
        </Button>
      )}
    </div>
  );
}
