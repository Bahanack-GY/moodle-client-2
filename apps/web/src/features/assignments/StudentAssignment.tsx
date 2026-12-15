/**
 * Student assignment (spec §5.6): instructions, "Ma remise" (online text with
 * autosaved draft + files), submit with confirmation, offline queueing, and a
 * "Statut" side panel. Grades are shown in neutral text, never red/green.
 */
import { useCallback, useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiErrorCode, SubmissionState, type SubmissionDto } from '@mc/types';
import {
  Alert02Icon,
  AlertCircleIcon,
  CheckmarkCircle02Icon,
  CloudUploadIcon,
  Delete02Icon,
  DragDropIcon,
  FloppyDiskIcon,
  InformationCircleIcon,
  LeftToRightListBulletIcon,
  Link01Icon,
  SentIcon,
  TextBoldIcon,
  TextItalicIcon,
  WifiOff01Icon,
} from '@hugeicons/core-free-icons';
import type { AssignmentView } from '../../api/types.ts';
import { endpoints } from '../../api/endpoints.ts';
import { isApiError } from '../../api/client.ts';
import { errorMessage } from '../../api/errors.ts';
import { qk, useCourses } from '../../api/queries.ts';
import { WriteToTeachers } from '../messages/contacts.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { getRuntime } from '../../runtime.ts';
import { StatusChip } from '../../components/status-chip.tsx';
import { Button } from '../../components/ui/button.tsx';
import { FieldError } from '../../components/ui/field.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Panel, PanelHeader } from '../../components/ui/misc.tsx';
import { ConfirmDialog } from '../../components/ui/overlay.tsx';
import { assignmentStatus } from '../../lib/domain.ts';
import { formatBytes, formatLongDate, formatNumber, formatShortDate, formatTime, hoursUntil } from '../../lib/format.ts';
import { sanitizeHtml } from '../../lib/sanitize.ts';
import { cn } from '../../lib/utils.ts';
import { DueLine, FileRow, extLabel, htmlToMarkup, markupToHtml, relativeDue } from './shared.tsx';

const AUTOSAVE_MS = 2000;

// ---------------------------------------------------------------------------
// Online-text editor: textarea + a roving-tabindex formatting toolbar.
// ---------------------------------------------------------------------------
function TextEditor({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [focusIdx, setFocusIdx] = useState(0);
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const apply = (kind: 'bold' | 'italic' | 'list' | 'link') => {
    const el = ref.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const sel = value.slice(s, e);
    let insert: string;
    let caretStart: number;
    let caretEnd: number;
    if (kind === 'list') {
      const lineStart = value.lastIndexOf('\n', s - 1) + 1;
      const block = value.slice(lineStart, e);
      const listed = block
        .split('\n')
        .map((l) => (l.startsWith('- ') ? l : `- ${l}`))
        .join('\n');
      const next = value.slice(0, lineStart) + listed + value.slice(e);
      onChange(next);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(lineStart + listed.length, lineStart + listed.length);
      });
      return;
    }
    if (kind === 'link') {
      const text = sel || t('assignments.submission.linkText');
      insert = `[${text}](https://)`;
      caretStart = s + text.length + 3;
      caretEnd = caretStart + 8;
    } else {
      const mark = kind === 'bold' ? '**' : '*';
      insert = `${mark}${sel}${mark}`;
      caretStart = s + mark.length;
      caretEnd = caretStart + sel.length;
    }
    onChange(value.slice(0, s) + insert + value.slice(e));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caretStart, caretEnd);
    });
  };

  const tools = [
    { kind: 'bold' as const, icon: TextBoldIcon, label: t('assignments.submission.bold') },
    { kind: 'italic' as const, icon: TextItalicIcon, label: t('assignments.submission.italic') },
    { kind: 'list' as const, icon: LeftToRightListBulletIcon, label: t('assignments.submission.list') },
    { kind: 'link' as const, icon: Link01Icon, label: t('assignments.submission.link') },
  ];
  const onToolbarKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const n = tools.length;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (focusIdx + (e.key === 'ArrowRight' ? 1 : -1) + n) % n;
    setFocusIdx(next);
    btnRefs.current[next]?.focus();
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-caption font-semibold">
        {t('assignments.submission.onlineText')}
      </label>
      <div className="overflow-hidden rounded-xl border border-border-strong bg-input focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
        <div
          role="toolbar"
          aria-label={t('assignments.submission.toolbar')}
          aria-controls={id}
          onKeyDown={onToolbarKey}
          className="flex gap-1 border-b border-border bg-card px-1.5 py-1"
        >
          {tools.map((tool, i) => (
            <button
              key={tool.kind}
              ref={(el) => {
                btnRefs.current[i] = el;
              }}
              type="button"
              tabIndex={i === focusIdx ? 0 : -1}
              aria-label={tool.label}
              title={tool.label}
              disabled={disabled}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setFocusIdx(i);
                apply(tool.kind);
              }}
              className="inline-flex size-11 items-center justify-center rounded-md text-foreground hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <Icon icon={tool.icon} size={18} />
            </button>
          ))}
        </div>
        <textarea
          ref={ref}
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          rows={8}
          aria-describedby={`${id}-help`}
          placeholder={t('assignments.submission.textPlaceholder')}
          className="block min-h-[12.5rem] w-full resize-y bg-input px-4 py-3 text-body text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
      </div>
      <p id={`${id}-help`} className="text-caption text-muted-foreground">
        {t('assignments.submission.textHelp')}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Files: drop zone + list (mock-only upload route).
// ---------------------------------------------------------------------------
function SubmissionFiles({ a, editable, onChanged }: { a: AssignmentView; editable: boolean; /** Save the draft so the change reaches Moodle at once. */ onChanged?: () => Promise<void> | void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [uploading, setUploading] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const files = a.submission?.files ?? [];
  const accepted = (a.acceptedFileTypes ?? []).map((x) => x.toLowerCase());
  const typesLabel = accepted.map((x) => x.replace(/^\./, '').toUpperCase()).join(', ');
  const maxBytes = a.maxFileBytes ?? null;
  const limits = [
    typesLabel,
    maxBytes ? t('assignments.submission.limitsSize', { size: formatBytes(maxBytes) }) : null,
    t('assignments.submission.limitsFiles', { count: a.maxFiles }),
  ]
    .filter(Boolean)
    .join(' · ');

  /** Adopt the SubmissionDto the server returned, then refresh lists. */
  const adopt = (sub: SubmissionDto) => {
    qc.setQueryData<AssignmentView>(qk.assignment(a.id), (old) => (old ? { ...old, submission: sub } : old));
    return qc.invalidateQueries({ queryKey: qk.assignmentsAll });
  };

  async function addFiles(list: FileList | File[]) {
    const incoming = Array.from(list);
    const errs: string[] = [];
    const ok: File[] = [];
    let room = a.maxFiles - files.length - uploading.length;
    for (const f of incoming) {
      const ext = `.${extLabel(f.name).toLowerCase()}`;
      if (accepted.length && !accepted.includes(ext)) errs.push(t('assignments.submission.errorType', { name: f.name, types: typesLabel }));
      else if (maxBytes && f.size > maxBytes) errs.push(t('assignments.submission.errorSize', { name: f.name, size: formatBytes(maxBytes) }));
      else if (room <= 0) {
        if (!errs.some((e) => e.startsWith(t('assignments.submission.errorCount', { count: a.maxFiles }))))
          errs.push(t('assignments.submission.errorCount', { count: a.maxFiles }));
      } else {
        ok.push(f);
        room -= 1;
      }
    }
    setErrors(errs);
    if (!ok.length) return;
    setUploading((u) => [...u, ...ok.map((f) => f.name)]);
    for (const f of ok) {
      try {
        await adopt(await endpoints.uploadFile(a.id, f));
      } catch {
        setErrors((e) => [...e, t('assignments.submission.errorUpload', { name: f.name })]);
      } finally {
        setUploading((u) => u.filter((n) => n !== f.name));
      }
    }
    // Attaching a file saves the draft: the file goes to Moodle right away and
    // stays listed (GET only returns files saved with the submission).
    await onChanged?.();
  }

  async function remove(fileId: string) {
    try {
      await adopt(await endpoints.removeSubmissionFile(a.id, fileId));
      await onChanged?.();
    } catch {
      /* the list stays as it was */
    }
  }

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (editable && e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
  };

  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-caption font-semibold">{t('assignments.submission.files')}</h3>
      {editable && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={cn(
            'flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-border-strong p-6 text-center',
            dragOver && 'border-primary bg-primary-subtle',
          )}
        >
          <Icon icon={DragDropIcon} size={32} className="text-muted-foreground" />
          <p className="text-body-sm">
            {t('assignments.submission.dropzone')}{' '}
            <Button
              variant="link"
              className="inline min-h-0 px-0 font-bold"
              aria-label={t('assignments.submission.browseLabel')}
              onClick={() => inputRef.current?.click()}
            >
              {t('assignments.submission.browse')}
            </Button>
          </p>
          <p className="text-caption text-muted-foreground">{limits}</p>
          <input
            ref={inputRef}
            type="file"
            multiple={a.maxFiles > 1}
            accept={accepted.join(',') || undefined}
            className="hidden"
            tabIndex={-1}
            aria-label={t('assignments.submission.browseLabel')}
            data-testid="submission-file-input"
            onChange={(e) => {
              if (e.target.files) void addFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      )}
      <div aria-live="polite" className="flex flex-col gap-1">
        {errors.map((err, i) => (
          <FieldError key={i} id={`file-err-${i}`}>
            {err}
          </FieldError>
        ))}
        {uploading.map((n) => (
          <p key={n} className="flex items-center gap-2 text-caption text-muted-foreground">
            <Spinner size={16} />
            {t('assignments.submission.uploading', { name: n })}
          </p>
        ))}
      </div>
      {files.length === 0 ? (
        <p className="text-body-sm text-muted-foreground">{t('assignments.submission.noFiles')}</p>
      ) : (
        <ul aria-label={t('assignments.submission.filesLabel')} className="flex flex-col gap-1">
          {files.map((f, i) => (
            <FileRow
              key={f.id ?? `${f.filename}-${i}`}
              file={f}
              pending={f.pending}
              trailing={
                editable && f.id ? (
                  <Button variant="ghost" size="icon" aria-label={t('assignments.submission.remove', { name: f.filename })} onClick={() => void remove(f.id!)}>
                    <Icon icon={Delete02Icon} />
                  </Button>
                ) : undefined
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Side panel "Statut"
// ---------------------------------------------------------------------------
/** "Écrire à l'enseignant" for the assignment's course (a question about the work). */
function AssignmentTeachers({ courseId, shortName }: { courseId: string; shortName?: string }) {
  const courses = useCourses();
  const code = shortName ?? courses.data?.find((c) => c.id === courseId)?.shortName ?? null;
  return <WriteToTeachers courseShortName={code} />;
}

function StatusPanel({ a }: { a: AssignmentView }) {
  const { t } = useTranslation();
  const status = assignmentStatus(a);
  const s = a.submission;
  const graded = status === 'graded' && s?.grade != null;
  const when = (iso: string) => t('assignments.statusPanel.on', { date: formatShortDate(iso), time: formatTime(iso) });
  return (
    <Panel aria-labelledby="status-title" className="flex flex-col gap-4 self-start">
      <h2 id="status-title" className="text-section">
        {t('assignments.statusPanel.title')}
      </h2>
      <dl className="flex flex-col gap-3 text-body-sm">
        <div className="flex flex-col gap-1">
          <dt className="text-caption font-semibold text-muted-foreground">{t('assignments.statusPanel.submission')}</dt>
          <dd>
            <StatusChip status={status} />
          </dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-caption font-semibold text-muted-foreground">{t('assignments.statusPanel.lastModified')}</dt>
          <dd className="tabular-nums">{s?.updatedAt ? when(s.updatedAt) : t('assignments.statusPanel.never')}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-caption font-semibold text-muted-foreground">{t('assignments.statusPanel.timeLeft')}</dt>
          <dd>{a.dueDate ? relativeDue(t, a.dueDate) : t('assignments.due.none')}</dd>
        </div>
        {graded && (
          <div className="flex flex-col gap-0.5">
            <dt className="text-caption font-semibold text-muted-foreground">{t('assignments.statusPanel.grade')}</dt>
            <dd className="text-stat tabular-nums text-foreground">
              {t('assignments.statusPanel.gradeValue', { value: formatNumber(s!.grade!), max: formatNumber(a.maxGrade) })}
            </dd>
          </div>
        )}
        {graded && s?.feedback && (
          <div className="flex flex-col gap-1">
            <dt className="text-caption font-semibold text-muted-foreground">{t('assignments.statusPanel.feedback')}</dt>
            <dd className="rounded-xl bg-muted p-3">{s.feedback}</dd>
          </div>
        )}
      </dl>
      <div className="flex flex-col gap-2 border-t border-border pt-4">
        <h3 className="text-caption font-semibold text-muted-foreground">{t('assignments.statusPanel.question')}</h3>
        <AssignmentTeachers courseId={a.courseId} shortName={a.courseShortName} />
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Main view
// ---------------------------------------------------------------------------
type SaveState = 'idle' | 'dirty' | 'saving' | 'error';

export function StudentAssignmentView({ a }: { a: AssignmentView }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { state: sync } = useSync();
  const desktop = getRuntime().client === 'desktop';
  const offline = sync.phase === 'offline';
  const status = assignmentStatus(a);
  const sub = a.submission;
  const closed = !!a.cutoffDate && new Date(a.cutoffDate).getTime() < Date.now();
  const editable = (!sub || sub.state === SubmissionState.DRAFT) && !closed;

  const [text, setText] = useState(() => htmlToMarkup(sub?.submissionText));
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<string | null>(sub?.state === SubmissionState.DRAFT ? sub.updatedAt : null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const version = useRef(0);
  const textRef = useRef(text);
  textRef.current = text;

  const invalidate = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: qk.assignmentsAll });
    if (desktop) await qc.invalidateQueries({ queryKey: qk.sync });
  }, [qc, desktop]);

  /** CONFLICT = submitted meanwhile (another device / Moodle): say so plainly. */
  const saveFailure = useCallback(
    (e: unknown) =>
      isApiError(e) && e.code === ApiErrorCode.CONFLICT
        ? t('assignments.submission.alreadySubmitted')
        : isApiError(e) && e.code !== 'UNKNOWN'
          ? errorMessage(t, e)
          : t('assignments.submission.errorSave'),
    [t],
  );

  const saveDraft = useCallback(async (manual = false) => {
    const v = version.current;
    setSaveState('saving');
    try {
      const res = await endpoints.saveSubmission(a.id, { submissionText: markupToHtml(textRef.current), state: 'DRAFT' });
      setSavedAt(res.updatedAt);
      setSaveState(version.current === v ? 'idle' : 'dirty');
      // A click deserves a visible confirmation; autosave stays quiet (live line only).
      if (manual) toast.success(t('assignments.submission.draftSavedToast'));
      await invalidate();
    } catch (e) {
      setSaveState('error');
      setSaveErrorMsg(saveFailure(e));
      if (isApiError(e) && e.code === ApiErrorCode.CONFLICT) await invalidate();
    }
  }, [a.id, invalidate, saveFailure, t]);

  const onTextChange = (v: string) => {
    setText(v);
    version.current += 1;
    setSaveState('dirty');
    setSubmitError(null);
  };

  // Autosave after 2 s without typing.
  useEffect(() => {
    if (!editable || saveState !== 'dirty') return;
    const id = setTimeout(() => void saveDraft(), AUTOSAVE_MS);
    return () => clearTimeout(id);
  }, [text, saveState, editable, saveDraft]);

  const submit = useMutation({
    mutationFn: () => endpoints.saveSubmission(a.id, { submissionText: markupToHtml(textRef.current), state: 'SUBMITTED' }),
    onSuccess: async (res) => {
      setConfirmOpen(false);
      setSaveState('idle');
      toast.success(res.sync === 'pending' ? t('assignments.submission.queued') : t('assignments.submission.submitted'));
      await invalidate();
    },
    onError: async (e) => {
      setConfirmOpen(false);
      setSubmitError(saveFailure(e));
      if (isApiError(e) && e.code === ApiErrorCode.CONFLICT) await invalidate();
    },
  });

  const askSubmit = () => {
    const hasText = text.trim().length > 0;
    const hasFiles = (a.submission?.files.length ?? 0) > 0;
    if (!hasText && !hasFiles) {
      setSubmitError(t('assignments.submission.errorEmpty'));
      return;
    }
    setConfirmOpen(true);
  };

  const dueSoon = !!a.dueDate && hoursUntil(a.dueDate) >= 0 && hoursUntil(a.dueDate) < 24;
  const showOfflineBanner = (editable && offline) || status === 'queued';

  return (
    <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-3">
      <div className="flex min-w-0 flex-col gap-4 md:gap-5 lg:col-span-2">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip status={status} />
            <span className="text-body-sm text-muted-foreground">{a.courseTitle}</span>
          </div>
          <DueLine iso={a.dueDate} />
          {a.cutoffDate && (
            <p className="text-caption text-muted-foreground">
              {t('assignments.due.cutoff', { date: formatLongDate(a.cutoffDate), time: formatTime(a.cutoffDate) })}
            </p>
          )}
        </div>

        {showOfflineBanner && (
          <div role="note" className="flex items-start gap-2.5 rounded-xl bg-warning-subtle px-4 py-3 text-body-sm text-warning-subtle-foreground">
            <Icon icon={WifiOff01Icon} size={20} className="mt-px shrink-0" />
            <div className="flex flex-col gap-1">
              <p>{t('assignments.submission.offlineBanner')}</p>
              {dueSoon && (
                <p className="flex items-center gap-1.5 font-bold">
                  <Icon icon={Alert02Icon} size={16} />
                  {t('assignments.submission.deadlineWarning')}
                </p>
              )}
            </div>
          </div>
        )}

        <Panel aria-labelledby="instructions-title">
          <PanelHeader id="instructions-title" title={t('assignments.detail.instructions')} />
          {a.intro ? (
            <div className="prose-moodle" dangerouslySetInnerHTML={{ __html: sanitizeHtml(a.intro) }} />
          ) : (
            <p className="text-body-sm text-muted-foreground">{t('assignments.detail.noInstructions')}</p>
          )}
          {(a.attachments?.length ?? 0) > 0 && (
            <div className="mt-4 flex flex-col gap-2">
              <h3 className="text-caption font-semibold">{t('assignments.detail.attachments')}</h3>
              <ul className="-mx-2 flex flex-col gap-1">
                {a.attachments!.map((f) => (
                  <FileRow key={f.id} file={f} />
                ))}
              </ul>
            </div>
          )}
        </Panel>

        <Panel aria-labelledby="submission-title" className="flex flex-col gap-5">
          <h2 id="submission-title" className="text-section">
            {t('assignments.submission.title')}
          </h2>

          {!editable ? (
            <>
              {sub && sub.state !== SubmissionState.DRAFT ? (
                // Clear "it's handed in" confirmation, and whether Moodle has it.
                <div
                  role="status"
                  className={cn(
                    'flex items-start gap-2.5 rounded-xl p-4 text-body-sm',
                    sub.sync === 'pending' ? 'bg-warning-subtle text-warning-subtle-foreground' : 'bg-success-subtle text-success-subtle-foreground',
                  )}
                >
                  <Icon icon={sub.sync === 'pending' ? CloudUploadIcon : CheckmarkCircle02Icon} size={22} className="mt-px shrink-0" />
                  <div className="flex flex-col gap-0.5">
                    <p className="font-bold">
                      {t('assignments.submission.doneTitle', { date: formatShortDate(sub.updatedAt), time: formatTime(sub.updatedAt) })}
                    </p>
                    <p>{sub.sync === 'pending' ? t('assignments.submission.doneQueued') : t('assignments.submission.doneSynced')}</p>
                  </div>
                </div>
              ) : (
                <p className="flex items-start gap-2 rounded-xl bg-muted p-3 text-body-sm">
                  <Icon icon={InformationCircleIcon} size={20} className="mt-px shrink-0 text-muted-foreground" />
                  {closed ? t('assignments.submission.closed') : t('assignments.submission.readOnlyNote')}
                </p>
              )}
              {a.requiresText && (
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-caption font-semibold">{t('assignments.submission.yourText')}</h3>
                  {sub?.submissionText ? (
                    <div className="prose-moodle rounded-xl border border-border p-4" dangerouslySetInnerHTML={{ __html: sanitizeHtml(sub.submissionText) }} />
                  ) : (
                    <p className="text-body-sm text-muted-foreground">{t('assignments.submission.noText')}</p>
                  )}
                </div>
              )}
              {a.requiresFile && <SubmissionFiles a={a} editable={false} />}
            </>
          ) : (
            <>
              {a.requiresText && <TextEditor value={text} onChange={onTextChange} />}
              {a.requiresFile && <SubmissionFiles a={a} editable onChanged={() => saveDraft()} />}

              <p aria-live="polite" className="flex min-h-5 items-center gap-1.5 text-caption text-muted-foreground">
                {saveState === 'saving' ? (
                  <>
                    <Spinner size={16} />
                    {t('assignments.submission.saving')}
                  </>
                ) : saveState === 'error' ? (
                  <span className="flex items-center gap-1.5 font-semibold text-destructive">
                    <Icon icon={AlertCircleIcon} size={16} />
                    {saveErrorMsg ?? t('assignments.submission.errorSave')}
                  </span>
                ) : savedAt && saveState === 'idle' ? (
                  <>
                    <Icon icon={FloppyDiskIcon} size={16} />
                    {desktop
                      ? t('assignments.submission.autosavedDevice', { time: formatTime(savedAt) })
                      : t('assignments.submission.autosavedServer', { time: formatTime(savedAt) })}
                  </>
                ) : saveState === 'dirty' ? (
                  t('assignments.submission.unsaved')
                ) : null}
              </p>

              {submitError && (
                <FieldError id="submit-error">{submitError}</FieldError>
              )}

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button variant="secondary" onClick={() => void saveDraft(true)} disabled={saveState === 'saving'}>
                  <Icon icon={FloppyDiskIcon} size={18} />
                  {t('assignments.submission.saveDraft')}
                </Button>
                <Button variant="primary" onClick={askSubmit} disabled={submit.isPending} aria-describedby={submitError ? 'submit-error' : undefined}>
                  <Icon icon={SentIcon} size={18} />
                  {t('assignments.submission.submit')}
                </Button>
              </div>
            </>
          )}
        </Panel>
      </div>

      <StatusPanel a={a} />

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('assignments.submission.confirmTitle')}
        description={t('assignments.submission.confirmBody')}
        confirmLabel={t('assignments.submission.confirm')}
        busy={submit.isPending}
        onConfirm={() => submit.mutate()}
      />
    </div>
  );
}
