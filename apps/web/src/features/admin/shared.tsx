import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircleIcon, LockKeyIcon } from '@hugeicons/core-free-icons';
import { ApiErrorCode, UserRole } from '@mc/types';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { isApiError } from '../../api/client.ts';
import { errorMessage } from '../../api/errors.ts';
import { Icon } from '../../components/ui/icon.tsx';
import { Chip, type ChipTone } from '../../components/ui/misc.tsx';
import { cn } from '../../lib/utils.ts';
import { formatShortDate, formatTime } from '../../lib/format.ts';

export function useAdminRole() {
  const { user } = useAuth();
  const role = user?.role;
  return {
    isAdmin: role === UserRole.ADMIN || role === UserRole.SUPERADMIN,
    isSuper: role === UserRole.SUPERADMIN,
  };
}

/** Codes whose server `message` is a useful business explanation. */
const DETAIL_CODES = new Set<string>([ApiErrorCode.CONFLICT, ApiErrorCode.VALIDATION_FAILED, ApiErrorCode.FORBIDDEN]);

/** Error from an admin action: plain-language message + the server's own explanation. */
export function AdminError({ error, className }: { error: unknown; className?: string }) {
  const { t } = useTranslation();
  if (!error) return null;
  const detail = isApiError(error) && DETAIL_CODES.has(String(error.code)) && error.message ? error.message : null;
  return (
    <div role="alert" className={cn('flex items-start gap-2.5 rounded-xl bg-destructive-subtle p-3 text-body-sm text-destructive-subtle-foreground', className)}>
      <Icon icon={AlertCircleIcon} size={20} className="mt-px shrink-0" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-semibold">{errorMessage(t, error)}</span>
        {detail && <span>{t('admin.serverDetail', { message: detail })}</span>}
      </div>
    </div>
  );
}

/** Visible explanation for disabled SUPERADMIN-only controls (referenced by aria-describedby). */
export function SuperOnlyNote({ id, className }: { id: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <p id={id} className={cn('flex items-center gap-1.5 text-caption font-semibold text-muted-foreground', className)}>
      <Icon icon={LockKeyIcon} size={16} className="shrink-0" />
      {t('admin.superOnly')}
    </p>
  );
}

export function useNoteId() {
  return `super-only-${useId().replace(/:/g, '')}`;
}

/** Horizontally scrollable, keyboard-focusable table container. */
export function TableRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="-mx-1 overflow-x-auto rounded-xl px-1 focus-visible:outline-2 focus-visible:outline-ring">
      {children}
    </div>
  );
}

export const thClass = 'border-b border-border px-3 py-2.5 text-start text-caption font-semibold whitespace-nowrap text-muted-foreground';
export const tdClass = 'border-b border-border px-3 py-2.5 align-middle text-body-sm';

export function dateTime(iso: string | null | undefined, never: string): string {
  if (!iso) return never;
  return `${formatShortDate(iso)} ${formatTime(iso)}`;
}

const ROLE_TONE: Record<UserRole, ChipTone> = {
  STUDENT: 'neutral',
  TEACHER: 'neutral',
  ADMIN: 'info',
  SUPERADMIN: 'primary',
};

export function RoleChip({ role }: { role: UserRole }) {
  const { t } = useTranslation();
  return <Chip tone={ROLE_TONE[role]}>{t(`common.role.${role}`)}</Chip>;
}
