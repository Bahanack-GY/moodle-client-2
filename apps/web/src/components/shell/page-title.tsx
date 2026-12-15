import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

interface PageTitle {
  title: string;
  subtitle?: ReactNode;
}
const Ctx = createContext<{ value: PageTitle; set: (v: PageTitle) => void } | null>(null);

export function PageTitleProvider({ children }: { children: ReactNode }) {
  const [value, set] = useState<PageTitle>({ title: '' });
  return <Ctx.Provider value={{ value, set }}>{children}</Ctx.Provider>;
}

export function usePageTitleValue(): PageTitle {
  return useContext(Ctx)?.value ?? { title: '' };
}

/**
 * Each screen declares its title once: it becomes the shell header's <h1>
 * (one per page, also shown in the phone top bar) and document.title.
 */
export function usePageTitle(title: string, subtitle?: ReactNode) {
  const ctx = useContext(Ctx);
  const { t } = useTranslation();
  const set = ctx?.set;
  useEffect(() => {
    set?.({ title, subtitle });
    document.title = title ? `${title} · ${t('common.appName')}` : t('common.appName');
  }, [set, title, subtitle, t]);
}
