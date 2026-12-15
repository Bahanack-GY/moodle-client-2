import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { UserRole, type CreateMoodleUserResponse } from '@mc/types';
import { Alert02Icon, CheckmarkCircle02Icon } from '@hugeicons/core-free-icons';
import { endpoints } from '../../api/endpoints.ts';
import { qk } from '../../api/queries.ts';
import { Button } from '../../components/ui/button.tsx';
import { Checkbox, SelectField, TextField } from '../../components/ui/field.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Dialog, DialogContent, DialogFooter } from '../../components/ui/overlay.tsx';
import { PasswordToggle } from '../login/PasswordToggle.tsx';
import { AdminError } from './shared.tsx';

type Field = 'username' | 'password' | 'firstname' | 'lastname' | 'email';
const EMPTY: Record<Field, string> = { username: '', password: '', firstname: '', lastname: '', email: '' };
const USERNAME = /^[a-z0-9._-]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const strong = (p: string) => p.length >= 8 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p);

export function CreateUserDialog({ open, onOpenChange, defaultRole }: { open: boolean; onOpenChange: (o: boolean) => void; defaultRole?: UserRole }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [values, setValues] = useState(EMPTY);
  const [role, setRole] = useState<UserRole>(defaultRole ?? UserRole.STUDENT);
  const [courses, setCourses] = useState<number[]>([]);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [showPw, setShowPw] = useState(false);
  const [result, setResult] = useState<CreateMoodleUserResponse | null>(null);
  const refs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({});

  const config = useQuery({ queryKey: qk.admin('config'), queryFn: endpoints.admin.config, enabled: open });
  const tokenSet = config.data?.serverTokenSet ?? false;
  const courseList = useQuery({ queryKey: qk.admin('courses'), queryFn: endpoints.admin.courses, enabled: open && tokenSet });

  const create = useMutation({
    mutationFn: () =>
      endpoints.admin.createMoodleUser({
        username: values.username.trim(),
        password: values.password,
        firstname: values.firstname.trim(),
        lastname: values.lastname.trim(),
        email: values.email.trim(),
        role,
        ...(courses.length ? { enrolInMoodleCourseIds: courses } : {}),
      }),
    onSuccess: async (res) => {
      toast.success(t('admin.create.created', { username: res.user.username }));
      await qc.invalidateQueries({ queryKey: qk.adminAll });
      if (res.warning) setResult(res);
      else onOpenChange(false);
    },
  });

  useEffect(() => {
    if (open) {
      setValues(EMPTY);
      setRole(UserRole.STUDENT);
      setCourses([]);
      setErrors({});
      setResult(null);
      setShowPw(false);
      create.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (f: Field) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setValues((v) => ({ ...v, [f]: e.target.value }));
    if (errors[f]) setErrors((x) => ({ ...x, [f]: undefined }));
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    const next: Partial<Record<Field, string>> = {};
    const req = t('admin.create.required');
    if (!values.username.trim()) next.username = req;
    else if (!USERNAME.test(values.username.trim())) next.username = t('admin.create.invalidUsername');
    if (!values.password) next.password = req;
    else if (!strong(values.password)) next.password = t('admin.create.weakPassword');
    if (!values.firstname.trim()) next.firstname = req;
    if (!values.lastname.trim()) next.lastname = req;
    if (!values.email.trim()) next.email = req;
    else if (!EMAIL.test(values.email.trim())) next.email = t('admin.create.invalidEmail');
    setErrors(next);
    const first = (['username', 'password', 'firstname', 'lastname', 'email'] as Field[]).find((f) => next[f]);
    if (first) {
      refs.current[first]?.focus();
      return;
    }
    create.mutate();
  }

  const field = (f: Field, extra: Partial<React.ComponentProps<typeof TextField>> = {}) => (
    <TextField
      ref={(el) => {
        refs.current[f] = el;
      }}
      label={t(`admin.create.${f}`)}
      value={values[f]}
      onChange={set(f)}
      error={errors[f]}
      readOnly={create.isPending}
      required
      {...extra}
    />
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={result ? t('admin.create.createdTitle') : t('admin.create.title')} description={result ? undefined : t('admin.create.description')} size="lg">
        {result ? (
          <div className="flex flex-col gap-4">
            <p className="flex items-center gap-2 text-body-sm font-semibold">
              <Icon icon={CheckmarkCircle02Icon} className="text-success" />
              {t('admin.create.created', { username: result.user.username })}
            </p>
            <div role="status" className="flex items-start gap-2.5 rounded-xl bg-warning-subtle p-3 text-body-sm text-warning-subtle-foreground">
              <Icon icon={Alert02Icon} size={20} className="mt-px shrink-0" />
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold">{t('admin.create.warningTitle')}</span>
                <span>{result.warning}</span>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>{t('admin.create.close')}</Button>
            </DialogFooter>
          </div>
        ) : (
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            <AdminError error={create.error} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {field('firstname', { autoComplete: 'off' })}
              {field('lastname', { autoComplete: 'off' })}
              {field('username', { autoComplete: 'off', autoCapitalize: 'none', spellCheck: false, description: t('admin.create.usernameHelp') })}
              {field('email', { type: 'email', autoComplete: 'off' })}
              {field('password', {
                type: showPw ? 'text' : 'password',
                autoComplete: 'new-password',
                description: t('admin.create.passwordHelp'),
                trailing: <PasswordToggle shown={showPw} onToggle={() => setShowPw((s) => !s)} />,
              })}
              <SelectField label={t('admin.create.role')} value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
                {[UserRole.STUDENT, UserRole.TEACHER, UserRole.ADMIN].map((r) => (
                  <option key={r} value={r}>
                    {t(`common.role.${r}`)}
                  </option>
                ))}
              </SelectField>
            </div>
            <fieldset className="flex flex-col gap-1 rounded-xl border border-border p-4">
              <legend className="px-1 text-caption font-semibold">{t('admin.create.courses')}</legend>
              {!tokenSet ? (
                <p className="text-body-sm text-muted-foreground">{t('admin.create.coursesUnavailable')}</p>
              ) : courseList.isPending ? (
                <Spinner size={18} />
              ) : (courseList.data ?? []).length === 0 ? (
                <p className="text-body-sm text-muted-foreground">{t('admin.create.noCourses')}</p>
              ) : (
                <>
                  <p className="text-caption text-muted-foreground">{t('admin.create.coursesHelp')}</p>
                  <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                    {courseList.data!.map((c) => (
                      <Checkbox
                        key={c.moodleId}
                        label={`${c.fullname} (${c.shortname})`}
                        checked={courses.includes(c.moodleId)}
                        onChange={(e) =>
                          setCourses((cs) => (e.target.checked ? [...cs, c.moodleId] : cs.filter((x) => x !== c.moodleId)))
                        }
                      />
                    ))}
                  </div>
                </>
              )}
            </fieldset>
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={create.isPending} aria-busy={create.isPending || undefined}>
                {create.isPending && <Spinner size={18} />}
                {create.isPending ? t('admin.create.creating') : t('admin.create.submit')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
