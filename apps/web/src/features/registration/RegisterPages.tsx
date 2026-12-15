/**
 * Public sign-up pages (ADR-013), reached from "Créer un compte" on the login page:
 *  /register                 choose Étudiant or Enseignant
 *  /register/student         the student creates their account, then is signed in
 *  /register/teacher         the teacher applies with identity documents (KYC)
 *  /register/teacher/sent    confirmation
 * Online only (the desktop relays them to central).
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import {
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  File01Icon,
  Image01Icon,
  Login03Icon,
  MailSend01Icon,
  StudentIcon,
  TeacherIcon,
  Upload04Icon,
} from '@hugeicons/core-free-icons';
import {
  isStrongPassword,
  MAX_REGISTRATION_FILE_BYTES,
  MOODLE_USERNAME_PATTERN,
  REGISTRATION_FILE_TYPES,
  type TeacherDocumentKind,
} from '@mc/types';
import { endpoints } from '../../api/endpoints.ts';
import { usePublicConfig } from '../../api/queries.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { Button, buttonVariants } from '../../components/ui/button.tsx';
import { FieldError, TextArea, TextField } from '../../components/ui/field.tsx';
import { Icon, Spinner, type IconSvg } from '../../components/ui/icon.tsx';
import { Skeleton } from '../../components/ui/misc.tsx';
import { formatBytes } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';
import { getCapabilities } from '../../runtime.ts';
import { PasswordToggle } from '../login/PasswordToggle.tsx';
import { EMAIL, FormError, OfflineNote, RegisterLayout, takenField, useOnline } from './shared.tsx';

// ---------------------------------------------------------------------------
// Choice
// ---------------------------------------------------------------------------
function ChoiceCard({ to, icon, title, body, closed }: { to: string; icon: IconSvg; title: string; body: string; closed: boolean }) {
  const { t } = useTranslation();
  const inner = (
    <>
      <span className={cn('inline-flex size-12 shrink-0 items-center justify-center rounded-2xl', closed ? 'bg-muted text-muted-foreground' : 'bg-primary-subtle text-primary-subtle-foreground')}>
        <Icon icon={icon} size={26} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-subsection font-bold">{title}</span>
        <span className="text-body-sm text-muted-foreground">{closed ? t('registration.choice.closedItem') : body}</span>
      </span>
      {!closed && <Icon icon={ArrowRight01Icon} className="shrink-0 self-center text-muted-foreground" />}
    </>
  );
  const base = 'flex items-start gap-4 rounded-2xl border border-border p-4 text-start';
  return closed ? (
    <div aria-disabled="true" className={cn(base, 'opacity-70')}>
      {inner}
    </div>
  ) : (
    <Link to={to} className={cn(base, 'transition-colors hover:border-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring')}>
      {inner}
    </Link>
  );
}

function LoginPrompt() {
  const { t } = useTranslation();
  return (
    <p className="text-center text-body-sm text-muted-foreground">
      {t('registration.choice.haveAccount')}{' '}
      <Link to="/login" className="inline-flex min-h-11 items-center font-bold text-primary hover:underline">
        {t('registration.choice.login')}
      </Link>
    </p>
  );
}

export function RegisterChoicePage() {
  const { t } = useTranslation();
  const config = usePublicConfig();
  const online = useOnline();
  const reg = config.data?.registration;
  const none = config.isSuccess && !reg?.students && !reg?.teachers;
  return (
    <RegisterLayout title={t('registration.choice.title')} subtitle={t('registration.choice.subtitle')} back={{ to: '/login', label: t('registration.choice.login') }}>
      {!online && <OfflineNote>{t('registration.choice.offline')}</OfflineNote>}
      {config.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-24 rounded-2xl" />
          <Skeleton className="h-24 rounded-2xl" />
        </div>
      ) : none ? (
        <p role="status" className="rounded-lg bg-muted p-3 text-body-sm">
          {t('registration.choice.closed')}
        </p>
      ) : (
        <ul aria-label={t('registration.choice.label')} className="flex flex-col gap-3">
          <li>
            <ChoiceCard to="/register/student" icon={StudentIcon} title={t('registration.choice.student')} body={t('registration.choice.studentBody')} closed={!reg?.students} />
          </li>
          <li>
            <ChoiceCard to="/register/teacher" icon={TeacherIcon} title={t('registration.choice.teacher')} body={t('registration.choice.teacherBody')} closed={!reg?.teachers} />
          </li>
        </ul>
      )}
      <LoginPrompt />
    </RegisterLayout>
  );
}

// ---------------------------------------------------------------------------
// Form helpers
// ---------------------------------------------------------------------------
type Values<F extends string> = Record<F, string>;
type Errors<F extends string> = Partial<Record<F, string>>;

function useFields<F extends string>(initial: Values<F>) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Errors<F>>({});
  const refs = useRef<Partial<Record<F, HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement | null>>>({});
  const bind = (f: F) => ({
    ref: (el: HTMLInputElement | HTMLTextAreaElement | null) => {
      refs.current[f] = el;
    },
    value: values[f],
    error: errors[f],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const v = e.target.value;
      setValues((x) => ({ ...x, [f]: v }));
      if (errors[f]) setErrors((x) => ({ ...x, [f]: undefined }));
    },
  });
  /** Show the errors and focus the first one (in `order`). */
  const fail = (next: Errors<F>, order: F[]) => {
    setErrors(next);
    const first = order.find((f) => next[f]);
    if (first) setTimeout(() => refs.current[first]?.focus(), 0);
    return !!first;
  };
  return { values, errors, setErrors, bind, fail, refs };
}

type IdentityField = 'firstname' | 'lastname' | 'email' | 'username' | 'password' | 'confirm';

function identityChecks<F extends string>(
  translate: TFunction,
  values: Values<F>,
): Errors<F> {
  const t = (k: string) => (translate as unknown as (key: string) => string)(k);
  const v = values as unknown as Record<IdentityField, string>;
  const e: Errors<F> = {};
  const req = t('registration.fields.required');
  const set = (f: F, m: string) => (e[f] = m);
  if (!v.firstname.trim()) set('firstname' as F, req);
  if (!v.lastname.trim()) set('lastname' as F, req);
  if (!v.email.trim()) set('email' as F, req);
  else if (!EMAIL.test(v.email.trim())) set('email' as F, t('registration.fields.invalidEmail'));
  if (!v.username.trim()) set('username' as F, req);
  else if (!MOODLE_USERNAME_PATTERN.test(v.username.trim())) set('username' as F, t('registration.fields.invalidUsername'));
  if (!v.password) set('password' as F, req);
  else if (!isStrongPassword(v.password)) set('password' as F, t('registration.fields.weakPassword'));
  if (!v.confirm) set('confirm' as F, req);
  else if (v.password && v.confirm !== v.password) set('confirm' as F, t('registration.fields.mismatch'));
  return e;
}

function PasswordFields({
  bindPassword,
  bindConfirm,
  busy,
}: {
  bindPassword: ReturnType<ReturnType<typeof useFields<'password'>>['bind']>;
  bindConfirm: ReturnType<ReturnType<typeof useFields<'confirm'>>['bind']>;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  return (
    <>
      <TextField
        {...bindPassword}
        label={t('registration.fields.password')}
        type={show ? 'text' : 'password'}
        autoComplete="new-password"
        description={t('registration.fields.passwordHelp')}
        readOnly={busy}
        required
        trailing={<PasswordToggle shown={show} onToggle={() => setShow((s) => !s)} />}
      />
      <TextField {...bindConfirm} label={t('registration.fields.confirm')} type={show ? 'text' : 'password'} autoComplete="new-password" readOnly={busy} required />
    </>
  );
}

function Fieldset({ legend, children, className }: { legend: string; children: ReactNode; className?: string }) {
  return (
    <fieldset className={cn('flex flex-col gap-4', className)}>
      <legend className="mb-3 text-subsection font-bold">{legend}</legend>
      {children}
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Student
// ---------------------------------------------------------------------------
type StudentField = 'firstname' | 'lastname' | 'email' | 'username' | 'password' | 'confirm';
const STUDENT_ORDER: StudentField[] = ['firstname', 'lastname', 'email', 'username', 'password', 'confirm'];

export function StudentSignupPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { signIn } = useAuth();
  const online = useOnline();
  const config = usePublicConfig();
  const f = useFields<StudentField>({ firstname: '', lastname: '', email: '', username: '', password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const closed = config.isSuccess && !config.data.registration?.students;
  const location = useLocation();
  // Signing in re-renders the public-only guard, which redirects to `?from=`:
  // set it up front so the new student lands on the catalogue.
  useEffect(() => {
    if (!new URLSearchParams(location.search).get('from')) {
      navigate({ search: `?from=${encodeURIComponent('/courses/catalogue')}` }, { replace: true });
    }
  }, [location.search, navigate]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    if (f.fail(identityChecks(t, f.values), STUDENT_ORDER)) return;
    setBusy(true);
    const v = f.values;
    const username = v.username.trim().toLowerCase();
    try {
      const res = await endpoints.registration.signupStudent({
        firstname: v.firstname.trim(), lastname: v.lastname.trim(), email: v.email.trim(), username, password: v.password,
      });
      if (getCapabilities().localProfiles) {
        // Desktop: the account now exists in Moodle; add it as a profile on this device.
        const p = await endpoints.createProfile({ username, password: v.password });
        signIn(await endpoints.localLogin({ profileId: p.id, password: v.password }), { remember: false, profileId: p.id });
      } else {
        signIn(res, { remember: false });
      }
      // The public-only guard now redirects to `?from=` (the catalogue).
      toast.success(t('registration.student.welcome', { name: res.user.name }));
    } catch (err) {
      const taken = takenField(err);
      if (taken) f.fail({ [taken]: t(taken === 'email' ? 'registration.fields.emailTaken' : 'registration.fields.usernameTaken') }, STUDENT_ORDER);
      else {
        setFormError(err);
        setTimeout(() => errorRef.current?.focus(), 0);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <RegisterLayout title={t('registration.student.title')} subtitle={t('registration.student.subtitle')} back={{ to: '/register', label: t('registration.choice.backToChoice') }}>
      {!online && <OfflineNote>{t('registration.choice.offline')}</OfflineNote>}
      {closed ? (
        <p role="status" className="rounded-lg bg-muted p-3 text-body-sm">{t('registration.choice.closed')}</p>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4" aria-describedby={formError ? 'signup-error' : undefined}>
          <FormError error={formError} id="signup-error" focusRef={errorRef} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField {...f.bind('firstname')} label={t('registration.fields.firstname')} autoComplete="given-name" readOnly={busy} required />
            <TextField {...f.bind('lastname')} label={t('registration.fields.lastname')} autoComplete="family-name" readOnly={busy} required />
          </div>
          <TextField {...f.bind('email')} label={t('registration.fields.email')} type="email" autoComplete="email" readOnly={busy} required />
          <TextField
            {...f.bind('username')}
            label={t('registration.fields.username')}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            description={t('registration.fields.usernameHelp')}
            readOnly={busy}
            required
          />
          <PasswordFields bindPassword={f.bind('password')} bindConfirm={f.bind('confirm')} busy={busy} />
          <Button type="submit" size="lg" className="w-full shadow-cta" disabled={busy || !online} aria-busy={busy || undefined}>
            {busy ? <Spinner /> : <Icon icon={Login03Icon} />}
            {busy ? t('registration.student.submitting') : t('registration.student.submit')}
          </Button>
        </form>
      )}
      <LoginPrompt />
    </RegisterLayout>
  );
}

// ---------------------------------------------------------------------------
// Teacher
// ---------------------------------------------------------------------------
type TeacherField = StudentField | 'phone' | 'institution' | 'subjects' | 'message' | TeacherDocumentKind;
const TEACHER_ORDER: TeacherField[] = [
  'firstname', 'lastname', 'email', 'phone', 'username', 'password', 'confirm', 'institution', 'subjects', 'identity', 'credential', 'other',
];
const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const PHONE = /^\+?[0-9 ().-]{6,25}$/;

function fileProblem(t: TFunction, file: File): string | null {
  const okType = (REGISTRATION_FILE_TYPES as readonly string[]).includes(file.type) || /\.(pdf|jpe?g|png)$/i.test(file.name);
  if (!okType) return t('registration.teacher.fileType');
  if (file.size > MAX_REGISTRATION_FILE_BYTES) return t('registration.teacher.fileSize');
  return null;
}

function DocumentPicker({
  kind,
  label,
  file,
  error,
  busy,
  onPick,
  onRemove,
  buttonRef,
}: {
  kind: TeacherDocumentKind;
  label: string;
  file: File | null;
  error?: string;
  busy: boolean;
  onPick: (f: File) => void;
  onRemove: () => void;
  buttonRef: (el: HTMLButtonElement | null) => void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const labelId = `doc-${kind}-label`;
  const errId = `doc-${kind}-error`;
  const stateId = `doc-${kind}-state`;
  const isImage = file && /^image\//.test(file.type);
  return (
    <div role="group" aria-labelledby={labelId} className={cn('flex flex-col gap-2 rounded-2xl border p-4', error ? 'border-destructive' : 'border-border')}>
      <span id={labelId} className="text-body-sm font-semibold">
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn('inline-flex size-10 shrink-0 items-center justify-center rounded-xl', file ? 'bg-primary-subtle text-primary-subtle-foreground' : 'bg-muted text-muted-foreground')}>
          <Icon icon={file ? (isImage ? Image01Icon : File01Icon) : Upload04Icon} size={20} />
        </span>
        <span id={stateId} className="min-w-0 flex-1 basis-40 text-body-sm">
          {file ? (
            <>
              <span className="block truncate font-semibold">{file.name}</span>
              <span className="text-caption text-muted-foreground">{formatBytes(file.size)}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{t('registration.teacher.noFile')}</span>
          )}
        </span>
        <div className="flex gap-2">
          <Button
            ref={buttonRef}
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label={`${file ? t('registration.teacher.replace') : t('registration.teacher.choose')} — ${label}`}
            aria-describedby={[stateId, error ? errId : null].filter(Boolean).join(' ')}
            aria-invalid={error ? true : undefined}
            onClick={() => input.current?.click()}
          >
            <Icon icon={Upload04Icon} size={18} />
            {file ? t('registration.teacher.replace') : t('registration.teacher.choose')}
          </Button>
          {file && (
            <Button type="button" variant="ghost" size="sm" disabled={busy} aria-label={t('registration.teacher.removeLabel', { name: file.name })} onClick={onRemove}>
              <Icon icon={Delete02Icon} size={18} />
              {t('registration.teacher.remove')}
            </Button>
          )}
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) onPick(picked);
          e.target.value = '';
        }}
      />
      {error && <FieldError id={errId}>{error}</FieldError>}
    </div>
  );
}

export function TeacherApplicationPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const online = useOnline();
  const config = usePublicConfig();
  const f = useFields<TeacherField>({
    firstname: '', lastname: '', email: '', username: '', password: '', confirm: '', phone: '', institution: '', subjects: '', message: '',
    identity: '', credential: '', other: '',
  });
  const [files, setFiles] = useState<Record<TeacherDocumentKind, File | null>>({ identity: null, credential: null, other: null });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<unknown>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const closed = config.isSuccess && !config.data.registration?.teachers;

  const pick = (kind: TeacherDocumentKind) => (file: File) => {
    const problem = fileProblem(t, file);
    if (problem) {
      f.setErrors((x) => ({ ...x, [kind]: problem }));
      return;
    }
    setFiles((x) => ({ ...x, [kind]: file }));
    f.setErrors((x) => ({ ...x, [kind]: undefined }));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    const v = f.values;
    const next: Errors<TeacherField> = identityChecks<StudentField>(t, v);
    const req = t('registration.fields.required');
    if (!v.phone.trim()) next.phone = req;
    else if (!PHONE.test(v.phone.trim())) next.phone = t('registration.fields.invalidPhone');
    if (!v.institution.trim()) next.institution = req;
    if (!v.subjects.trim()) next.subjects = req;
    if (!files.identity) next.identity = t('registration.teacher.fileRequired');
    if (!files.credential) next.credential = t('registration.teacher.fileRequired');
    for (const k of ['identity', 'credential', 'other'] as const) if (f.errors[k] && !next[k] && !files[k]) next[k] = f.errors[k];
    if (f.fail(next, TEACHER_ORDER)) return;

    const form = new FormData();
    const username = v.username.trim().toLowerCase();
    const fields = {
      firstname: v.firstname.trim(), lastname: v.lastname.trim(), email: v.email.trim(), phone: v.phone.trim(), username,
      password: v.password, institution: v.institution.trim(), subjects: v.subjects.trim(),
    };
    for (const [k, val] of Object.entries(fields)) form.append(k, val);
    if (v.message.trim()) form.append('message', v.message.trim());
    for (const k of ['identity', 'credential', 'other'] as const) if (files[k]) form.append(k, files[k]!);
    setBusy(true);
    try {
      const res = await endpoints.registration.applyTeacher(form);
      navigate('/register/teacher/sent', { replace: true, state: { name: v.firstname.trim(), username: res.username } });
    } catch (err) {
      const taken = takenField(err);
      if (taken) f.fail({ [taken]: t(taken === 'email' ? 'registration.fields.emailTaken' : 'registration.fields.usernameTaken') }, TEACHER_ORDER);
      else {
        setFormError(err);
        setTimeout(() => errorRef.current?.focus(), 0);
      }
    } finally {
      setBusy(false);
    }
  }

  const docs: { kind: TeacherDocumentKind; label: string }[] = [
    { kind: 'identity', label: t('registration.teacher.docIdentity') },
    { kind: 'credential', label: t('registration.teacher.docCredential') },
    { kind: 'other', label: t('registration.teacher.docOther') },
  ];

  return (
    <RegisterLayout wide title={t('registration.teacher.title')} subtitle={t('registration.teacher.subtitle')} back={{ to: '/register', label: t('registration.choice.backToChoice') }}>
      {!online && <OfflineNote>{t('registration.choice.offline')}</OfflineNote>}
      {closed ? (
        <p role="status" className="rounded-lg bg-muted p-3 text-body-sm">{t('registration.choice.closed')}</p>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-8" aria-describedby={formError ? 'apply-error' : undefined}>
          <FormError error={formError} id="apply-error" focusRef={errorRef} />
          <Fieldset legend={t('registration.teacher.sectionYou')}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField {...f.bind('firstname')} label={t('registration.fields.firstname')} autoComplete="given-name" readOnly={busy} required />
              <TextField {...f.bind('lastname')} label={t('registration.fields.lastname')} autoComplete="family-name" readOnly={busy} required />
              <TextField {...f.bind('email')} label={t('registration.fields.email')} type="email" autoComplete="email" readOnly={busy} required />
              <TextField {...f.bind('phone')} label={t('registration.fields.phone')} type="tel" autoComplete="tel" description={t('registration.fields.phoneHelp')} readOnly={busy} required />
            </div>
          </Fieldset>
          <Fieldset legend={t('registration.teacher.sectionAccount')}>
            <TextField
              {...f.bind('username')}
              label={t('registration.fields.username')}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              description={t('registration.fields.usernameHelp')}
              readOnly={busy}
              required
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <PasswordFields bindPassword={f.bind('password')} bindConfirm={f.bind('confirm')} busy={busy} />
            </div>
          </Fieldset>
          <Fieldset legend={t('registration.teacher.sectionTeaching')}>
            <TextField {...f.bind('institution')} label={t('registration.fields.institution')} autoComplete="organization" readOnly={busy} required />
            <TextField {...f.bind('subjects')} label={t('registration.fields.subjects')} description={t('registration.fields.subjectsHelp')} readOnly={busy} required />
            <TextArea {...f.bind('message')} label={t('registration.fields.message')} description={t('registration.fields.messageHelp')} maxLength={1000} readOnly={busy} className="min-h-24" />
          </Fieldset>
          <Fieldset legend={t('registration.teacher.sectionDocuments')}>
            <p className="-mt-2 text-body-sm text-muted-foreground">{t('registration.teacher.documentsHelp')}</p>
            {docs.map((d) => (
              <DocumentPicker
                key={d.kind}
                kind={d.kind}
                label={d.label}
                file={files[d.kind]}
                error={f.errors[d.kind]}
                busy={busy}
                onPick={pick(d.kind)}
                onRemove={() => setFiles((x) => ({ ...x, [d.kind]: null }))}
                buttonRef={(el) => {
                  f.refs.current[d.kind] = el;
                }}
              />
            ))}
          </Fieldset>
          <Button type="submit" size="lg" className="w-full shadow-cta" disabled={busy || !online} aria-busy={busy || undefined}>
            {busy ? <Spinner /> : <Icon icon={MailSend01Icon} />}
            {busy ? t('registration.teacher.submitting') : t('registration.teacher.submit')}
          </Button>
        </form>
      )}
      <LoginPrompt />
    </RegisterLayout>
  );
}

// ---------------------------------------------------------------------------
// Sent
// ---------------------------------------------------------------------------
export function ApplicationSentPage() {
  const { t } = useTranslation();
  const state = (useLocation().state ?? {}) as { name?: string; username?: string };
  const headingRef = useRef<HTMLDivElement>(null);
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <RegisterLayout title={t('registration.sent.title')}>
      <div ref={headingRef} tabIndex={-1} role="status" className="flex flex-col gap-4 outline-none">
        <span className="inline-flex size-14 items-center justify-center rounded-2xl bg-success-subtle text-success-subtle-foreground">
          <Icon icon={CheckmarkCircle02Icon} size={30} />
        </span>
        <p className="text-body">{state.name ? t('registration.sent.body', { name: state.name }) : t('registration.sent.bodyAnonymous')}</p>
        {state.username && <p className="text-body-sm text-muted-foreground">{t('registration.sent.next', { username: state.username })}</p>}
      </div>
      <Link to="/login" className={buttonVariants({ size: 'lg', className: 'w-full' })}>
        <Icon icon={Login03Icon} />
        {t('registration.sent.login')}
      </Link>
    </RegisterLayout>
  );
}
