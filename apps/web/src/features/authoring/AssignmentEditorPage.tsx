/**
 * Assignment editor (ADR-015): create or change a Moodle assignment. One form
 * in two columns: what students read (title, instructions) and how they hand
 * it in on one side; the dates, the grade and the one primary action on the
 * other. Online only, like all course editing; a deleted assignment goes
 * through the course item menu ("Supprimer").
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiErrorCode, ASSIGNMENT_LIMITS, assignmentIssues, parseDecimal, type AssignmentDraftDto, type AssignmentIssue } from '@mc/types';
import { AlertCircleIcon, ArrowLeft01Icon, Attachment01Icon, InformationCircleIcon, SentIcon, TextFontIcon } from '@hugeicons/core-free-icons';
import { isApiError } from '../../api/client.ts';
import { endpoints } from '../../api/endpoints.ts';
import { errorMessage } from '../../api/errors.ts';
import { useAssignmentEditor, useCourse } from '../../api/queries.ts';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Checkbox, FieldError, SelectField, TextArea, TextField } from '../../components/ui/field.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Panel, Skeleton } from '../../components/ui/misc.tsx';
import { Tooltip } from '../../components/ui/overlay.tsx';
import { ErrorPanel, LoadingHint } from '../../components/ui/states.tsx';
import { formatBytes, formatNumber } from '../../lib/format.ts';
import { cn } from '../../lib/utils.ts';
import { useAfterAuthoring, useAuthoringBlock } from './useAuthoring.ts';
import { draftFromEditor, fileSizeOptions, ISSUE_FIELD, newAssignmentDraft } from './assignment-draft.ts';
import { fromLocalInput, toLocalInput } from './quiz-draft.ts';

const ISSUES = new Set<string>(Object.keys(ISSUE_FIELD));

/** The VALIDATION_FAILED details the editor can explain. */
function serverIssues(err: unknown): AssignmentIssue[] {
  if (!isApiError(err) || err.code !== ApiErrorCode.VALIDATION_FAILED) return [];
  return (err.details ?? []).filter((d): d is AssignmentIssue => ISSUES.has(d));
}

/** One way to hand the work in (online text / files), as a large, labelled checkbox card. */
function SubmissionType({
  id,
  icon,
  label,
  hint,
  checked,
  onChange,
  describedBy,
  invalid,
}: {
  id: string;
  icon: typeof TextFontIcon;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  describedBy?: string;
  invalid?: boolean;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        'flex min-h-16 cursor-pointer items-start gap-3 rounded-2xl border p-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring',
        checked ? 'border-primary bg-primary-subtle' : 'border-border-strong hover:bg-muted',
        invalid && 'border-destructive',
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className="mt-0.5 size-[1.125rem] shrink-0 cursor-pointer rounded border-border-strong outline-none"
      />
      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
        <Icon icon={icon} size={18} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body-sm font-bold">{label}</span>
        <span className="text-caption text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

export function AssignmentEditorPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { courseId = '', moduleId } = useParams();
  const [params] = useSearchParams();
  const from = params.get('from');
  const isNew = !moduleId;
  const course = useCourse(courseId);
  const editor = useAssignmentEditor(moduleId ?? null);
  const block = useAuthoringBlock(true);
  const after = useAfterAuthoring();

  const [draft, setDraft] = useState<AssignmentDraftDto | null>(() => (isNew ? newAssignmentDraft() : null));
  const [sectionId, setSectionId] = useState(params.get('section') ?? '');
  const [gradeText, setGradeText] = useState('20');
  const [attempted, setAttempted] = useState(false);

  useEffect(() => {
    if (!isNew && editor.data && !draft) {
      setDraft(draftFromEditor(editor.data));
      setGradeText(formatNumber(editor.data.maxGrade, 2));
    }
  }, [isNew, editor.data, draft]);

  // New assignment without a section (from the assignments page): the first one.
  const sections = useMemo(() => [...(course.data?.sections ?? [])].sort((a, b) => a.sectionIndex - b.sectionIndex), [course.data]);
  useEffect(() => {
    if (isNew && !sectionId && sections[0]) setSectionId(sections[0].id);
  }, [isNew, sectionId, sections]);

  usePageTitle(isNew ? t('authoring.assign.newTitle') : t('authoring.assign.editTitle'), course.data?.title);

  const issues = useMemo(() => (draft ? assignmentIssues(draft) : []), [draft]);

  // Where "back" (and a successful save) leads: where the teacher came from.
  const assignmentId = editor.data?.assignmentId ?? null;
  const backTo =
    from === 'assignments' ? '/assignments' : from === 'assignment' && assignmentId ? `/assignments/${encodeURIComponent(assignmentId)}` : `/courses/${encodeURIComponent(courseId)}`;
  const backLabel = from === 'assignments' ? t('authoring.assign.backToList') : from === 'assignment' && assignmentId ? t('authoring.assign.backToAssignment') : t('authoring.quiz.backToCourse');

  const save = useMutation({
    mutationFn: async (d: AssignmentDraftDto) => {
      if (isNew) return endpoints.authoring.createAssignment(courseId, { ...d, sectionId });
      return endpoints.authoring.updateAssignment(moduleId!, d);
    },
    onSuccess: async () => {
      await after(courseId);
      toast.success(isNew ? t('authoring.toast.assignCreated') : t('authoring.toast.assignSaved'));
      void navigate(backTo);
    },
  });

  const back = (
    <Link to={backTo} className="inline-flex min-h-11 items-center gap-1.5 self-start text-body-sm font-semibold text-primary hover:underline">
      <Icon icon={ArrowLeft01Icon} size={18} />
      {backLabel}
    </Link>
  );

  if (!isNew && editor.isPending) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-11 w-48" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <Skeleton className="h-96 rounded-3xl" />
          <Skeleton className="h-96 rounded-3xl" />
        </div>
        <LoadingHint />
      </div>
    );
  }
  if (!isNew && editor.isError) {
    return (
      <>
        {back}
        <ErrorPanel error={editor.error} onRetry={() => void editor.refetch()} />
      </>
    );
  }
  if (!draft) return null;

  const update = (patch: Partial<AssignmentDraftDto>) => setDraft({ ...draft, ...patch });
  const issue = (i: AssignmentIssue) => (attempted && issues.includes(i) ? t(`authoring.assign.issue.${i}`) : null);
  const dueError = issue('dueDate') ?? issue('dates');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (block) return;
    setAttempted(true);
    if (issues.length > 0) {
      // Take the teacher to the first thing to fix.
      requestAnimationFrame(() => document.getElementById(ISSUE_FIELD[issues[0]!])?.focus());
      return;
    }
    save.mutate(draft);
  };

  const primaryLabel = save.isPending ? (isNew ? t('authoring.assign.publishing') : t('authoring.quiz.saving')) : isNew ? t('authoring.assign.publish') : t('authoring.quiz.save');
  const primary = (
    <Button type="submit" size="lg" className="w-full" aria-disabled={block ? true : undefined} disabled={save.isPending} aria-busy={save.isPending || undefined}>
      {save.isPending ? <Spinner /> : <Icon icon={SentIcon} />}
      {primaryLabel}
    </Button>
  );

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4 md:gap-5">
      {back}
      {block && (
        <p role="status" className="flex items-start gap-3 rounded-xl bg-warning-subtle p-4 text-body-sm font-semibold text-warning-subtle-foreground">
          <Icon icon={AlertCircleIcon} className="shrink-0" />
          {block}
        </p>
      )}
      {!isNew && editor.data?.hasSubmissions && (
        <p role="status" className="flex items-start gap-3 rounded-xl bg-info-subtle p-4 text-body-sm font-semibold text-info-subtle-foreground">
          <Icon icon={InformationCircleIcon} className="shrink-0" />
          {t('authoring.assign.hasSubmissions')}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4 md:gap-5">
          <Panel aria-labelledby="assign-what-title" className="flex flex-col gap-4">
            <h2 id="assign-what-title" className="text-section">
              {t('authoring.assign.what')}
            </h2>
            <TextField
              id="assign-name"
              label={t('authoring.assign.name')}
              value={draft.name}
              maxLength={ASSIGNMENT_LIMITS.maxName}
              onChange={(e) => update({ name: e.target.value })}
              error={issue('name')}
              required
            />
            <TextArea
              id="assign-intro"
              label={t('authoring.assign.intro')}
              description={t('authoring.assign.introHint')}
              value={draft.intro}
              rows={8}
              maxLength={ASSIGNMENT_LIMITS.maxIntro}
              onChange={(e) => update({ intro: e.target.value })}
              error={issue('intro')}
              className="min-h-48"
            />
            {isNew && sections.length > 0 && (
              <SelectField label={t('authoring.assign.section')} value={sectionId} onChange={(e) => setSectionId(e.target.value)} containerClassName="sm:max-w-md">
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </SelectField>
            )}
          </Panel>

          <Panel aria-labelledby="assign-how-title" className="flex flex-col gap-4">
            <fieldset className="flex min-w-0 flex-col gap-3" aria-describedby={issue('submissionTypes') ? 'assign-types-error' : undefined}>
              <legend id="assign-how-title" className="mb-1 text-section">
                {t('authoring.assign.how')}
              </legend>
              <p className="text-caption text-muted-foreground">{t('authoring.assign.howHint')}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SubmissionType
                  id="assign-onlinetext"
                  icon={TextFontIcon}
                  label={t('authoring.assign.onlineText')}
                  hint={t('authoring.assign.onlineTextHint')}
                  checked={draft.onlineText}
                  onChange={(onlineText) => update({ onlineText })}
                  describedBy={issue('submissionTypes') ? 'assign-types-error' : undefined}
                  invalid={!!issue('submissionTypes')}
                />
                <SubmissionType
                  id="assign-files"
                  icon={Attachment01Icon}
                  label={t('authoring.assign.files')}
                  hint={t('authoring.assign.filesHint')}
                  checked={draft.fileSubmissions}
                  onChange={(fileSubmissions) => update({ fileSubmissions })}
                  describedBy={issue('submissionTypes') ? 'assign-types-error' : undefined}
                  invalid={!!issue('submissionTypes')}
                />
              </div>
              {issue('submissionTypes') && <FieldError id="assign-types-error">{issue('submissionTypes')}</FieldError>}
              {draft.fileSubmissions && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <SelectField id="assign-maxfiles" label={t('authoring.assign.maxFiles')} value={String(draft.maxFiles)} onChange={(e) => update({ maxFiles: Number(e.target.value) })}>
                    {Array.from({ length: ASSIGNMENT_LIMITS.maxFiles }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField id="assign-maxbytes" label={t('authoring.assign.maxFileBytes')} value={String(draft.maxFileBytes)} onChange={(e) => update({ maxFileBytes: Number(e.target.value) })}>
                    {fileSizeOptions(draft.maxFileBytes).map((b) => (
                      <option key={b} value={b}>
                        {b === 0 ? t('authoring.assign.courseLimit') : formatBytes(b)}
                      </option>
                    ))}
                  </SelectField>
                  {issue('maxFiles') && <FieldError id="assign-maxfiles-error">{issue('maxFiles')}</FieldError>}
                  {issue('maxFileBytes') && <FieldError id="assign-maxbytes-error">{issue('maxFileBytes')}</FieldError>}
                </div>
              )}
            </fieldset>
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-4 md:gap-5 lg:sticky lg:top-5 lg:self-start">
          <Panel aria-labelledby="assign-dates-title" className="flex flex-col gap-4">
            <h2 id="assign-dates-title" className="text-section">
              {t('authoring.assign.dates')}
            </h2>
            <TextField
              id="assign-open"
              label={t('authoring.assign.open')}
              type="datetime-local"
              value={toLocalInput(draft.allowSubmissionsFromDate)}
              onChange={(e) => update({ allowSubmissionsFromDate: fromLocalInput(e.target.value) })}
              description={t('authoring.assign.openHint')}
            />
            <TextField
              id="assign-due"
              label={t('authoring.assign.due')}
              type="datetime-local"
              value={toLocalInput(draft.dueDate)}
              onChange={(e) => update({ dueDate: fromLocalInput(e.target.value) })}
              error={dueError}
              required
            />
            <TextField
              id="assign-cutoff"
              label={t('authoring.assign.cutoff')}
              type="datetime-local"
              value={toLocalInput(draft.cutoffDate)}
              onChange={(e) => update({ cutoffDate: fromLocalInput(e.target.value) })}
              description={t('authoring.assign.cutoffHint')}
              error={issue('cutoffDate')}
            />
            <TextField
              id="assign-grading-due"
              label={t('authoring.assign.gradingDue')}
              type="datetime-local"
              value={toLocalInput(draft.gradingDueDate)}
              onChange={(e) => update({ gradingDueDate: fromLocalInput(e.target.value) })}
              description={t('authoring.assign.gradingDueHint')}
              error={issue('gradingDueDate')}
            />
          </Panel>

          <Panel aria-labelledby="assign-publish-title" className="flex flex-col gap-4">
            <h2 id="assign-publish-title" className="text-section">
              {t('authoring.assign.gradeAndPublish')}
            </h2>
            <TextField
              id="assign-grade"
              label={t('authoring.assign.maxGrade')}
              inputMode="decimal"
              value={gradeText}
              onChange={(e) => {
                setGradeText(e.target.value);
                const n = parseDecimal(e.target.value);
                update({ maxGrade: Number.isNaN(n) ? NaN : n });
              }}
              description={t('authoring.assign.maxGradeHint')}
              error={issue('maxGrade')}
              containerClassName="max-w-48"
            />
            <Checkbox label={t('authoring.assign.visible')} checked={draft.visible} onChange={(e) => update({ visible: e.target.checked })} />
            <div className="flex flex-col gap-2 border-t border-border pt-4">
              {attempted && issues.length > 0 && (
                <p role="alert" className="flex items-start gap-2 rounded-lg bg-warning-subtle p-3 text-body-sm font-semibold text-warning-subtle-foreground">
                  <Icon icon={AlertCircleIcon} size={18} className="mt-0.5 shrink-0" />
                  {t('authoring.assign.fixErrors', { count: issues.length })}
                </p>
              )}
              {save.error && (
                <div role="alert" className="flex flex-col gap-1 rounded-lg bg-destructive-subtle p-3 text-body-sm text-destructive-subtle-foreground">
                  <p>{errorMessage(t, save.error)}</p>
                  {/* Moodle's own checks (e.g. a lower grade limit) come back as our issue codes. */}
                  {serverIssues(save.error).map((i) => (
                    <p key={i}>{t(`authoring.assign.issue.${i}`)}</p>
                  ))}
                </div>
              )}
              {block ? <Tooltip content={block}>{primary}</Tooltip> : primary}
            </div>
          </Panel>
        </div>
      </div>
    </form>
  );
}
