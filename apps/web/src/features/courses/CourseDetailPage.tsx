/**
 * Course detail (spec §5.5): tinted header band, tabs Contenu · Devoirs ·
 * Notes, sections accordion with module rows and the per-file availability
 * control. Every piece of Moodle HTML goes through sanitizeHtml().
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Accordion } from 'radix-ui';
import { htmlToPlain, type GradeDto, type MediaFileDto, type ModuleDto, type QuizDto, type SectionDto } from '@mc/types';
import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUpRight01Icon,
  AssignmentsIcon,
  Calendar03Icon,
  ChartColumnIcon,
  Download04Icon,
  FolderOpenIcon,
  HardDriveIcon,
  RefreshIcon,
} from '@hugeicons/core-free-icons';
import type { AssignmentView, CourseDetail } from '../../api/types.ts';
import { useAssignments, useCourse, useFiles, useGrades, useQuizzes } from '../../api/queries.ts';
import { useQuery } from '@tanstack/react-query';
import { endpoints } from '../../api/endpoints.ts';
import { sanitizeHtml } from '../../lib/sanitize.ts';
import { QuizRow, QuizStatusChip } from '../quizzes/shared.tsx';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { StatusChip } from '../../components/status-chip.tsx';
import { Button, buttonVariants } from '../../components/ui/button.tsx';
import { Icon, Spinner } from '../../components/ui/icon.tsx';
import { Chip, Panel, ProgressBar, Skeleton, Tabs, TabsContent, TabsList } from '../../components/ui/misc.tsx';
import { Dialog, DialogContent, DialogTrigger, Tooltip } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, LoadingHint, OfflineBanner } from '../../components/ui/states.tsx';
import { assignmentStatus, isGradeCategory, isGradeTotal, offlineByCourse } from '../../lib/domain.ts';
import { useDownloads } from '../../lib/downloads.tsx';
import { formatBytes, formatLongDate, formatNumber, formatPercent, formatTime } from '../../lib/format.ts';
import { cn, tintFor, TINT_CLASSES } from '../../lib/utils.ts';
import { getCapabilities } from '../../runtime.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { FileAvailability } from './FileAvailability.tsx';
import { ClampedHtml } from './ClampedHtml.tsx';
import { WriteToTeachers } from '../messages/contacts.tsx';
import { fileIcon, fileTypeLabel, moduleIcon } from './files.tsx';
import { AddContentButton, AddSectionButton, ModuleActions, SectionActions } from '../authoring/CourseAuthoring.tsx';
import { useAuthoringBlock } from '../authoring/useAuthoring.ts';
import { ParticipantsTab } from './ParticipantsTab.tsx';
import { EnrolmentReviewPanel, useCourseRequests } from '../registration/EnrolmentReview.tsx';

// ---------------------------------------------------------------------------
// Header band
// ---------------------------------------------------------------------------
function HeaderBand({ course, files }: { course: CourseDetail; files: MediaFileDto[] | undefined }) {
  const { isTeacher } = useAuth();
  const { t } = useTranslation();
  const caps = getCapabilities();
  const { online, syncNow, syncDisabledReason } = useSync();
  const downloads = useDownloads();
  const tint = TINT_CLASSES[tintFor(course.id)];
  const off = files ? offlineByCourse(files).get(course.id) : undefined;
  const missing = (files ?? []).filter((f) => !f.downloaded).map((f) => f.id);
  const busy = downloads.isBusy((files ?? []).map((f) => f.id));

  let action: React.ReactNode = null;
  if (caps.deviceStorage && off) {
    const allDone = off.state === 'downloaded';
    const label = busy ? t('courses.detail.downloading') : allDone ? t('courses.detail.update') : t('courses.detail.downloadAll');
    const reason = !online ? (syncDisabledReason ?? t('common.unavailableOffline')) : null;
    const btn = (
      <Button
        variant={allDone ? 'outline' : 'primary'}
        aria-disabled={reason || busy ? true : undefined}
        aria-busy={busy || undefined}
        onClick={reason || busy ? undefined : () => (allDone ? syncNow() : void downloads.download(missing))}
        className={cn(allDone && 'bg-card')}
      >
        {busy ? <Spinner size={18} /> : <Icon icon={allDone ? RefreshIcon : Download04Icon} size={18} />}
        {label}
      </Button>
    );
    action = (
      <div className="flex flex-wrap items-center gap-3">
        {reason ? <Tooltip content={reason}>{btn}</Tooltip> : btn}
        <span className="inline-flex items-center gap-1.5 text-caption font-semibold">
          <Icon icon={HardDriveIcon} size={18} className={tint.text} />
          {t('courses.detail.storage', { size: formatBytes(off.bytes) })}
        </span>
      </div>
    );
  }

  return (
    <section aria-label={course.title} className={cn('flex flex-col gap-4 rounded-3xl p-5 sm:p-6', tint.bg)}>
      <nav aria-label={t('courses.detail.breadcrumb')}>
        <ol className="flex flex-wrap items-center gap-1 text-body-sm">
          <li>
            <Link to="/courses" className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-foreground hover:underline">
              <Icon icon={ArrowLeft01Icon} size={18} />
              {t('courses.title')}
            </Link>
          </li>
          <li aria-hidden="true" className="text-muted-foreground">
            ›
          </li>
          <li>
            <span aria-current="page" className={cn('font-bold', tint.text)}>
              {course.shortName ?? course.title}
            </span>
          </li>
        </ol>
      </nav>
      <div className="flex flex-col gap-1">
        {course.categoryName && <p className="text-caption font-semibold text-muted-foreground">{course.categoryName}</p>}
        {course.teachers && course.teachers.length > 0 && (
          <p className="text-body-sm font-semibold">{t('courses.card.teachers', { names: [...new Set(course.teachers)].join(', ') })}</p>
        )}
        {course.teachers && course.teachers.length > 0 && !isTeacher && (
          <WriteToTeachers courseShortName={course.shortName} />
        )}
      </div>
      {course.summary && <ClampedHtml html={course.summary} className="max-w-3xl" />}
      {course.progress != null && (
        <div className="flex max-w-md items-center gap-3">
          <ProgressBar value={course.progress} label={t('courses.card.progress', { name: course.title })} trackClassName="bg-card" fillClassName={tint.fill} />
          <span className="text-body-sm font-bold tabular-nums">{formatPercent(course.progress)}</span>
        </div>
      )}
      {action}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Module rows
// ---------------------------------------------------------------------------
const rowClass = 'grid min-h-14 grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-muted';

/** A content row; teachers get the item's actions beside it (ADR-011). */
function Item({ actions, className, children }: { actions?: ReactNode; className?: string; children: ReactNode }) {
  if (!actions) return <li className={className}>{children}</li>;
  return (
    <li className="flex items-start gap-1">
      <div className={cn('min-w-0 flex-1', className)}>{children}</div>
      <span className="flex min-h-14 shrink-0 items-center">{actions}</span>
    </li>
  );
}

function LeadingIcon({ icon }: { icon: Parameters<typeof Icon>[0]['icon'] }) {
  return (
    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
      <Icon icon={icon} />
    </span>
  );
}

function FileRow({ file, media, title, indent, actions }: { file: ModuleDto['files'][number]; media: MediaFileDto | undefined; title?: string; indent?: boolean; actions?: ReactNode }) {
  const meta = [fileTypeLabel(file.filename), formatBytes(file.fileSize)].filter(Boolean).join(' · ');
  return (
    <Item className={cn(rowClass, indent && 'ms-6')} actions={actions}>
      <LeadingIcon icon={fileIcon(file.mimeType, file.filename)} />
      <span className="flex min-w-0 flex-col">
        <span className="line-clamp-2 text-body font-semibold break-words">{title ?? file.filename}</span>
        <span className="truncate text-caption text-muted-foreground">{title && title !== file.filename ? `${file.filename} · ${meta}` : meta}</span>
      </span>
      <FileAvailability file={file} media={media} title={title} />
    </Item>
  );
}

function FolderRow({ module, mediaById, actions }: { module: ModuleDto; mediaById: Map<string, MediaFileDto>; actions?: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panelId = `folder-${module.id}`;
  return (
    <Item className="flex flex-col" actions={actions}>
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)} className={cn(rowClass, 'w-full text-start')}>
        <LeadingIcon icon={open ? FolderOpenIcon : moduleIcon('folder')} />
        <span className="flex min-w-0 flex-col">
          <span className="line-clamp-2 text-body font-semibold break-words">{module.name}</span>
          <span className="truncate text-caption text-muted-foreground">
            {t('courses.module.type.folder')} · {t('courses.detail.filesCount', { count: module.files.length })}
          </span>
        </span>
        <Icon icon={ArrowDown01Icon} className={cn('me-3 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ul id={panelId} className="flex flex-col">
          {module.files.map((f) => (
            <FileRow key={f.id} file={f} media={mediaById.get(f.id)} indent />
          ))}
        </ul>
      )}
    </Item>
  );
}

const KNOWN_TYPES = ['resource', 'folder', 'url', 'assign', 'page', 'label', 'forum', 'quiz'] as const;
type ModKey = (typeof KNOWN_TYPES)[number] | 'other';
function modKey(modType: string): ModKey {
  return (KNOWN_TYPES as readonly string[]).includes(modType) ? (modType as ModKey) : 'other';
}

function ModuleRow({
  module,
  mediaById,
  assignments,
  quizzes,
  actions,
}: {
  module: ModuleDto;
  mediaById: Map<string, MediaFileDto>;
  assignments: AssignmentView[];
  quizzes: QuizDto[];
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  const { isTeacher } = useAuth();
  if (module.modType === 'folder') return <FolderRow module={module} mediaById={mediaById} actions={actions} />;
  if (module.files.length === 1 && module.modType === 'resource') {
    return <FileRow file={module.files[0]!} media={mediaById.get(module.files[0]!.id)} title={module.name} actions={actions} />;
  }
  // Moodle "label": a text shown right in the section (announcement, instructions).
  if (module.modType === 'label' && module.description) {
    return (
      <Item actions={actions} className="px-2 py-2">
        <ClampedHtml html={module.description} className="text-body" />
      </Item>
    );
  }
  if (module.modType === 'url' && module.externalUrl) {
    return (
      <Item actions={actions}>
        <a href={module.externalUrl} target="_blank" rel="noopener noreferrer" className={rowClass}>
          <LeadingIcon icon={moduleIcon('url')} />
          <span className="flex min-w-0 flex-col">
            <span className="line-clamp-2 text-body font-semibold break-words">{module.name}</span>
            <span className="truncate text-caption text-muted-foreground">{t(`courses.module.type.${modKey('url')}`)}</span>
          </span>
          <Icon icon={ArrowUpRight01Icon} className="me-3 text-muted-foreground" />
          <span className="sr-only">{t('courses.module.newTab')}</span>
        </a>
      </Item>
    );
  }
  if (module.modType === 'assign') {
    const a = assignments.find((x) => x.name === module.name);
    const content = (
      <>
        <LeadingIcon icon={AssignmentsIcon} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="line-clamp-2 text-body font-semibold break-words">{module.name}</span>
          <span className="flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground">
            {t(`courses.module.type.${modKey('assign')}`)}
            {a?.dueDate && (
              <span className="inline-flex items-center gap-1">
                <Icon icon={Calendar03Icon} size={14} />
                {t('courses.detail.dueOn', { date: formatLongDate(a.dueDate), time: formatTime(a.dueDate) })}
              </span>
            )}
          </span>
        </span>
        <span className="flex items-center gap-2">
          {a && a.submission !== undefined && !a.counts && <StatusChip status={assignmentStatus(a)} className="hidden sm:inline-flex" />}
          {a && <Icon icon={ArrowRight01Icon} className="me-3 text-muted-foreground" />}
        </span>
      </>
    );
    return <Item actions={actions}>{a ? <Link to={`/assignments/${a.id}`} className={rowClass}>{content}</Link> : <div className={rowClass}>{content}</div>}</Item>;
  }
  if (module.modType === 'quiz') {
    // ModuleDto has no instance id: match the quiz by name within the course.
    const quiz = quizzes.find((x) => x.name === module.name);
    const content = (
      <>
        <LeadingIcon icon={moduleIcon('quiz')} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="line-clamp-2 text-body font-semibold break-words">{module.name}</span>
          <span className="truncate text-caption text-muted-foreground">{t(`courses.module.type.${modKey('quiz')}`)}</span>
        </span>
        <span className="flex items-center gap-2">
          {quiz && !isTeacher && <QuizStatusChip quiz={quiz} className="hidden sm:inline-flex" />}
          {quiz && <Icon icon={ArrowRight01Icon} className="me-3 text-muted-foreground" />}
        </span>
      </>
    );
    return <Item actions={actions}>{quiz ? <Link to={`/quizzes/${quiz.id}`} className={rowClass}>{content}</Link> : <div className={rowClass}>{content}</div>}</Item>;
  }
  // Moodle "page": its content is an index.html file — read it in-app (sanitised).
  const pageFile = module.modType === 'page' ? module.files.find((f) => /\.html?$/i.test(f.filename)) : undefined;
  if (pageFile) return <PageModuleRow module={module} fileId={pageFile.id} actions={actions} />;
  // page / label / forum / anything else: informational row.
  return (
    <Item className={rowClass} actions={actions}>
      <LeadingIcon icon={moduleIcon(module.modType)} />
      <span className="flex min-w-0 flex-col">
        <span className="line-clamp-2 text-body font-semibold break-words">{module.name}</span>
        <span className="truncate text-caption text-muted-foreground">{t(`courses.module.type.${modKey(module.modType)}`)}</span>
      </span>
      <span />
    </Item>
  );
}

function PageModuleRow({ module, fileId, actions }: { module: ModuleDto; fileId: string; actions?: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const page = useQuery({
    queryKey: ['files', 'page', fileId],
    queryFn: async () => sanitizeHtml(await (await endpoints.fileBlob(fileId)).text()),
    enabled: open,
    staleTime: Infinity,
  });
  return (
    <Item actions={actions}>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <button type="button" className={cn(rowClass, 'w-full text-start')}>
            <LeadingIcon icon={moduleIcon('page')} />
            <span className="flex min-w-0 flex-col">
              <span className="line-clamp-2 text-body font-semibold break-words">{module.name}</span>
              <span className="truncate text-caption text-muted-foreground">{t('courses.module.readPage')}</span>
            </span>
            <Icon icon={ArrowRight01Icon} className="me-3 text-muted-foreground" />
          </button>
        </DialogTrigger>
        <DialogContent title={module.name} size="lg">
          {page.isPending ? (
            <Skeleton className="h-32" />
          ) : page.isError ? (
            <ErrorPanel error={page.error} onRetry={() => void page.refetch()} />
          ) : (
            <div className="prose-moodle" dangerouslySetInnerHTML={{ __html: page.data }} />
          )}
        </DialogContent>
      </Dialog>
    </Item>
  );
}

function SectionSummary({ html }: { html: string }) {
  return (
    <div className="px-2 pb-2">
      <ClampedHtml html={html} className="text-body-sm text-muted-foreground" />
    </div>
  );
}

/** Open sections per course id, kept for the session. */
const openSections = new Map<string, string[]>();

/** Small courses open entirely: the resource is one click away (round 3 UX). */
const OPEN_ALL_MAX_MODULES = 25;

/** Sections worth showing: anything with content or a summary. */
function visibleSections(course: CourseDetail): SectionDto[] {
  if (course.canEdit) return course.sections;
  const shown = course.sections.filter((s) => s.modules.length > 0 || (s.summary ?? '').trim() !== '');
  return shown.length > 0 ? shown : course.sections;
}

/** Moodle's default English section names, in plain words. */
function sectionTitle(t: TFunction, s: SectionDto): string {
  const name = s.name.trim();
  if (/^general$/i.test(name)) return t('courses.detail.sectionGeneral');
  if (!name || /^(new section|topic \d+|section \d+)$/i.test(name)) return t('courses.detail.sectionN', { n: s.sectionIndex });
  return name;
}

/** How an item is named in menus: labels have no real name, so their text. */
function moduleTitle(t: TFunction, m: ModuleDto): string {
  if (m.modType !== 'label') return m.name;
  const text = htmlToPlain(m.description ?? m.name).replace(/\s+/g, ' ');
  return text.length > 40 ? `${text.slice(0, 40)}…` : text || t('authoring.module.textLabel');
}

function defaultOpen(course: CourseDetail): string[] {
  const sections = visibleSections(course);
  const modules = sections.reduce((n, s) => n + s.modules.length, 0);
  if (modules <= OPEN_ALL_MAX_MODULES) return sections.filter((s) => s.modules.length > 0 || s.summary).map((s) => s.id);
  const current = course.currentSection?.split(' · ')[0]?.trim().toLowerCase();
  const open = new Set<string>();
  const first = course.sections[0];
  if (first) open.add(first.id);
  if (current) {
    const s = course.sections.find((x) => x.name.toLowerCase().startsWith(current));
    if (s) open.add(s.id);
  }
  return [...open];
}

function ContentTab({ course, files, assignments, quizzes }: { course: CourseDetail; files: MediaFileDto[] | undefined; assignments: AssignmentView[]; quizzes: QuizDto[] }) {
  const { t } = useTranslation();
  const canEdit = !!course.canEdit;
  const block = useAuthoringBlock(canEdit);
  // Expansion is remembered per course (by section id), so a background refetch
  // or a remount never collapses what the user opened.
  const [open, setOpenState] = useState<string[]>(() => openSections.get(course.id) ?? defaultOpen(course));
  const setOpen = (ids: string[]) => {
    openSections.set(course.id, ids);
    setOpenState(ids);
  };
  const mediaById = useMemo(() => new Map((files ?? []).map((f) => [f.id, f])), [files]);
  const sections = useMemo(() => visibleSections(course), [course]);
  const allOpen = open.length >= sections.length;

  return (
    <div className="flex flex-col gap-3">
      <div className={cn('flex flex-wrap items-center gap-2', canEdit ? 'justify-between' : 'justify-end')}>
        {canEdit && <AddSectionButton courseId={course.id} block={block} />}
        <Button variant="ghost" onClick={() => setOpen(allOpen ? [] : sections.map((s) => s.id))}>
          <Icon icon={ArrowDown01Icon} size={18} className={cn('transition-transform', allOpen && 'rotate-180')} />
          {allOpen ? t('courses.detail.collapseAll') : t('courses.detail.expandAll')}
        </Button>
      </div>
      <Accordion.Root type="multiple" value={open} onValueChange={setOpen} className="flex flex-col gap-3">
        {sections.map((s: SectionDto) => (
          <Accordion.Item key={s.id} value={s.id} className="rounded-2xl bg-card dark:border dark:border-border">
            <Accordion.Header asChild>
              <h3>
                <Accordion.Trigger className="group flex min-h-[3.25rem] w-full items-center gap-3 rounded-2xl px-4 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                  <span className="min-w-0 flex-1 text-subsection">{sectionTitle(t, s)}</span>
                  {/* The count is not part of the section's name (it reads "Section 1, 2 éléments"). */}
                  <span className="sr-only">, {t('courses.detail.itemsCount', { count: s.modules.length })}</span>
                  <span
                    aria-hidden="true"
                    data-count={t('courses.detail.itemsCount', { count: s.modules.length })}
                    className="shrink-0 text-caption text-muted-foreground tabular-nums before:content-[attr(data-count)]"
                  />
                  <Icon icon={ArrowDown01Icon} className="shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
                </Accordion.Trigger>
              </h3>
            </Accordion.Header>
            <Accordion.Content className="px-2 pb-3 sm:px-3">
              {s.summary && <SectionSummary html={s.summary} />}
              {s.modules.length === 0 ? (
                <p className="px-2 py-3 text-body-sm text-muted-foreground">{t('courses.detail.emptySection')}</p>
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {s.modules.map((m) => (
                    <ModuleRow
                      key={m.id}
                      module={m}
                      mediaById={mediaById}
                      assignments={assignments}
                      quizzes={quizzes}
                      actions={canEdit ? <ModuleActions courseId={course.id} module={m} title={moduleTitle(t, m)} block={block} /> : undefined}
                    />
                  ))}
                </ul>
              )}
              {canEdit && (
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-border ps-2 pt-3">
                  <AddContentButton courseId={course.id} section={s} sectionName={sectionTitle(t, s)} block={block} />
                  <SectionActions courseId={course.id} section={s} title={sectionTitle(t, s)} block={block} />
                </div>
              )}
            </Accordion.Content>
          </Accordion.Item>
        ))}
      </Accordion.Root>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Assignments + grades tabs
// ---------------------------------------------------------------------------
function AssignmentsTab({ courseId }: { courseId: string }) {
  const { t } = useTranslation();
  const q = useAssignments(courseId);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0) return <EmptyState icon={AssignmentsIcon} title={t('courses.detail.noAssignments')} />;
  const list = [...q.data].sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'));
  return (
    <Panel className="p-2 sm:p-3">
      <ul className="flex flex-col divide-y divide-border">
        {list.map((a) => (
          <li key={a.id}>
            <Link to={`/assignments/${a.id}`} className="grid min-h-16 grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-2 py-2 hover:bg-muted">
              <LeadingIcon icon={AssignmentsIcon} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-body font-semibold">{a.name}</span>
                <span className="text-caption text-muted-foreground">
                  {a.dueDate ? t('courses.detail.dueOn', { date: formatLongDate(a.dueDate), time: formatTime(a.dueDate) }) : t('courses.detail.noDueDate')}
                </span>
              </span>
              {a.counts ? (
                <Chip tone="primary" icon={AssignmentsIcon}>
                  {t('dashboard.toGradeMeta', { course: a.courseShortName ?? a.courseTitle, count: a.counts.toGrade })}
                </Chip>
              ) : (
                <StatusChip status={assignmentStatus(a)} />
              )}
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function QuizzesTab({ courseId }: { courseId: string }) {
  const { t } = useTranslation();
  const q = useQuizzes(courseId);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0) return <EmptyState icon={moduleIcon('quiz')} title={t('quizzes.list.emptyCourse')} />;
  return (
    <Panel className="p-2 sm:p-3">
      <ul aria-label={t('quizzes.list.listLabel')} className="flex flex-col divide-y divide-border">
        {q.data.map((quiz) => (
          <li key={quiz.id}>
            <QuizRow quiz={quiz} showCourse={false} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function gradeText(g: GradeDto): string {
  return g.grade == null ? '—' : `${formatNumber(g.grade)}${g.maxGrade ? ` / ${formatNumber(g.maxGrade)}` : ''}`;
}

function GradesTab({ courseId }: { courseId: string }) {
  const { t } = useTranslation();
  const { isTeacher } = useAuth();
  const q = useGrades(courseId);
  if (isTeacher) {
    return (
      <Panel>
        <EmptyState
          icon={ChartColumnIcon}
          title={t('courses.detail.gradesTeacher')}
          action={
            <Link to={`/grades?course=${encodeURIComponent(courseId)}`} className={buttonVariants({ variant: 'primary' })}>
              {t('courses.detail.openGradebook')}
            </Link>
          }
        />
      </Panel>
    );
  }
  if (q.isPending) return <Skeleton className="h-48" />;
  if (q.isError) return <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0) return <EmptyState icon={ChartColumnIcon} title={t('courses.detail.noGrades')} />;
  return (
    <Panel className="overflow-x-auto p-0 sm:p-0">
      <table className="w-full min-w-[32rem] border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-border text-start text-caption text-muted-foreground">
            <th scope="col" className="px-4 py-3 text-start font-semibold">{t('courses.detail.gradeItem')}</th>
            <th scope="col" className="px-4 py-3 text-end font-semibold">{t('courses.detail.gradeValue')}</th>
            <th scope="col" className="px-4 py-3 text-end font-semibold">{t('courses.detail.gradeRange')}</th>
            <th scope="col" className="px-4 py-3 text-end font-semibold">{t('courses.detail.gradePercent')}</th>
          </tr>
        </thead>
        <tbody>
          {q.data.map((g) =>
            isGradeCategory(g) ? (
              <tr key={g.id} className="bg-muted">
                <th scope="row" colSpan={4} className="px-4 py-2.5 text-start font-bold">
                  {g.itemName}
                </th>
              </tr>
            ) : (
              <tr key={g.id} className={cn('border-b border-border last:border-0', isGradeTotal(g) && 'text-subsection font-extrabold')}>
                <th scope="row" className={cn('px-4 py-3 text-start font-semibold', isGradeTotal(g) && 'font-extrabold')}>
                  {isGradeTotal(g) ? t('courses.detail.total') : g.itemName}
                </th>
                <td className="px-4 py-3 text-end tabular-nums">
                  {g.grade == null ? <span aria-label={t('common.notGraded')}>—</span> : gradeText(g)}
                </td>
                <td className="px-4 py-3 text-end text-muted-foreground tabular-nums">{g.maxGrade ? `0–${formatNumber(g.maxGrade)}` : ''}</td>
                <td className="px-4 py-3 text-end tabular-nums">{g.percentage == null ? '—' : `${formatNumber(g.percentage, 1)} %`}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export function CourseDetailPage() {
  const { t } = useTranslation();
  const { courseId = '' } = useParams();
  const course = useCourse(courseId);
  const files = useFiles(courseId);
  const assignments = useAssignments(courseId);
  const quizzes = useQuizzes(courseId);
  const { state: sync } = useSync();
  const caps = getCapabilities();
  const [tab, setTab] = useState('content');
  // ADR-013: the course's teachers see the pending enrolment requests in their own tab.
  const requests = useCourseRequests(course.data?.serverId, !!course.data?.canEdit);

  usePageTitle(course.data?.title ?? (course.isError ? t('courses.detail.notFound') : ''), course.data?.shortName ?? undefined);

  if (course.isPending) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-48 rounded-3xl" />
        <Skeleton className="h-11 w-72" />
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-14 rounded-2xl" />
        ))}
        <LoadingHint />
      </div>
    );
  }
  if (course.isError) return <ErrorPanel error={course.error} onRetry={() => void course.refetch()} />;

  const c = course.data;
  const off = caps.deviceStorage && files.data ? offlineByCourse(files.data).get(c.id) : undefined;
  const offline = sync.phase === 'offline';

  return (
    <>
      {offline && (off && off.state !== 'downloaded' ? <OfflineBanner>{t('courses.detail.notDownloadedBanner')}</OfflineBanner> : <OfflineBanner savedAt={sync.lastSyncedAt} />)}
      <HeaderBand course={c} files={files.data} />
      <Tabs value={tab} onValueChange={setTab} className="flex flex-col gap-4">
        <TabsList
          label={t('courses.detail.tabs')}
          tabs={[
            { value: 'content', label: t('courses.detail.tabContent') },
            { value: 'assignments', label: t('courses.detail.tabAssignments') },
            { value: 'quizzes', label: t('quizzes.course.tab') },
            { value: 'grades', label: t('courses.detail.tabGrades') },
            { value: 'participants', label: t('courses.participants.tab') },
            ...(c.canEdit && c.serverId != null
              ? [{ value: 'requests', label: requests.data?.length ? t('registration.review.tabCount', { count: requests.data.length }) : t('registration.review.tab') }]
              : []),
          ]}
        />
        <TabsContent value="content" className="outline-none">
          {files.isError && <ErrorPanel error={files.error} onRetry={() => void files.refetch()} className="mb-3" />}
          <ContentTab course={c} files={files.data} assignments={assignments.data ?? []} quizzes={quizzes.data ?? []} />
        </TabsContent>
        <TabsContent value="assignments" className="outline-none">
          <AssignmentsTab courseId={c.id} />
        </TabsContent>
        <TabsContent value="quizzes" className="outline-none">
          <QuizzesTab courseId={c.id} />
        </TabsContent>
        <TabsContent value="grades" className="outline-none">
          <GradesTab courseId={c.id} />
        </TabsContent>
        <TabsContent value="participants" className="outline-none">
          <ParticipantsTab courseId={c.id} />
        </TabsContent>
        {c.canEdit && c.serverId != null && (
          <TabsContent value="requests" className="outline-none">
            <EnrolmentReviewPanel moodleCourseId={c.serverId} courseName={c.title} />
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}
