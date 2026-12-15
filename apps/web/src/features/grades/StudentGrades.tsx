/**
 * Student gradebook (spec §5.7), read-only. Grades are shown in neutral text
 * (no red/green, §3.1). Table on md+, one card per item on phones.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { GradeDto } from '@mc/types';
import { ChartColumnIcon, Comment01Icon, TaskDone01Icon } from '@hugeicons/core-free-icons';
import { useCourses, useGrades } from '../../api/queries.ts';
import { groupGrades, isGradeCategory, isGradeTotal, type CourseGrades } from '../../lib/domain.ts';
import { formatNumber } from '../../lib/format.ts';
import { cn, TINT_CLASSES, type Tint } from '../../lib/utils.ts';
import { Icon, type IconSvg } from '../../components/ui/icon.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SelectField } from '../../components/ui/field.tsx';
import { Panel, Skeleton } from '../../components/ui/misc.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, LoadingHint } from '../../components/ui/states.tsx';
import { GradesOfflineBanner } from './GradesOfflineBanner.tsx';

/** "15,5" or an em dash announced as "Pas encore noté". */
export function GradeValue({ value, className }: { value: number | null; className?: string }) {
  const { t } = useTranslation();
  if (value == null) {
    return (
      <span role="img" aria-label={t('common.notGraded')} className={cn('text-muted-foreground', className)}>
        —
      </span>
    );
  }
  return <span className={cn('tabular-nums', className)}>{formatNumber(value, 2)}</span>;
}

function Percent({ value }: { value: number | null }) {
  const { t } = useTranslation();
  if (value == null) return <span aria-hidden="true" className="text-muted-foreground">—</span>;
  return <span className="tabular-nums">{t('common.percent', { value: formatNumber(value, 1) })}</span>;
}

function FeedbackButton({ item }: { item: GradeDto }) {
  const { t } = useTranslation();
  if (!item.feedback) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t('grades.table.feedbackFor', { item: item.itemName })}>
          <Icon icon={Comment01Icon} />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label={t('grades.table.feedbackTitle')} align="end">
        <p className="mb-1 text-caption font-bold text-muted-foreground">{item.itemName}</p>
        <p className="text-body-sm">{item.feedback}</p>
      </PopoverContent>
    </Popover>
  );
}

function SummaryTile({ value, label, icon, tint }: { value: string; label: string; icon: IconSvg; tint: Tint }) {
  const tc = TINT_CLASSES[tint];
  return (
    <div className={cn('flex min-h-[6.5rem] flex-col justify-between gap-2 rounded-2xl p-4', tc.bg)}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-stat tabular-nums">{value}</span>
        <Icon icon={icon} className={cn('shrink-0', tc.text)} />
      </div>
      <span className="text-caption font-semibold">{label}</span>
    </div>
  );
}

function rangeText(g: GradeDto) {
  return g.maxGrade != null ? `0–${formatNumber(g.maxGrade)}` : '—';
}

function GradesTable({ cg }: { cg: CourseGrades }) {
  const { t } = useTranslation();
  const rows = cg.rows.filter((r) => !isGradeTotal(r));
  return (
    <div className="hidden overflow-x-auto md:block">
      <table className="w-full border-collapse text-body-sm">
        <caption className="sr-only">{t('grades.table.caption', { course: cg.courseTitle })}</caption>
        <thead>
          <tr className="border-b border-border text-caption text-muted-foreground">
            <th scope="col" className="px-3 py-3 text-start font-semibold">{t('grades.table.item')}</th>
            <th scope="col" className="px-3 py-3 text-end font-semibold">{t('grades.table.grade')}</th>
            <th scope="col" className="px-3 py-3 text-end font-semibold">{t('grades.table.range')}</th>
            <th scope="col" className="px-3 py-3 text-end font-semibold">{t('grades.table.percentage')}</th>
            <th scope="col" className="px-3 py-3 text-start font-semibold">{t('grades.table.feedback')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) =>
            isGradeCategory(r) ? (
              <tr key={r.id} className="bg-muted">
                <th scope="colgroup" colSpan={5} className="rounded-md px-3 py-2.5 text-start font-bold">
                  {r.itemName}
                </th>
              </tr>
            ) : (
              <tr key={r.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 ps-6 text-start font-semibold">{r.itemName}</th>
                <td className="px-3 py-2 text-end font-bold">
                  <GradeValue value={r.grade} />
                </td>
                <td className="px-3 py-2 text-end tabular-nums text-muted-foreground">{rangeText(r)}</td>
                <td className="px-3 py-2 text-end">
                  <Percent value={r.percentage} />
                </td>
                <td className="px-3 py-1">
                  <FeedbackButton item={r} />
                </td>
              </tr>
            ),
          )}
        </tbody>
        {cg.total && (
          <tfoot>
            <tr className="border-t-2 border-border-strong text-subsection font-extrabold">
              <th scope="row" className="px-3 py-3 text-start">{t('grades.table.total')}</th>
              <td className="px-3 py-3 text-end">
                <GradeValue value={cg.total.grade} />
              </td>
              <td className="px-3 py-3 text-end tabular-nums">{rangeText(cg.total)}</td>
              <td className="px-3 py-3 text-end">
                <Percent value={cg.total.percentage} />
              </td>
              <td />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function GradeCards({ cg }: { cg: CourseGrades }) {
  const { t } = useTranslation();
  const rows = cg.rows.filter((r) => !isGradeTotal(r));
  return (
    <div className="flex flex-col gap-3 md:hidden">
      {rows.map((r) =>
        isGradeCategory(r) ? (
          <h3 key={r.id} className="mt-2 rounded-md bg-muted px-3 py-2 text-body-sm font-bold">
            {r.itemName}
          </h3>
        ) : (
          <article key={r.id} className="flex flex-col gap-2 rounded-xl border border-border p-4">
            <div className="flex items-start justify-between gap-2">
              <h4 className="text-body-sm font-bold">{r.itemName}</h4>
              <FeedbackButton item={r} />
            </div>
            <dl className="grid grid-cols-3 gap-2 text-caption">
              <div>
                <dt className="text-muted-foreground">{t('grades.card.grade')}</dt>
                <dd className="text-subsection font-extrabold">
                  <GradeValue value={r.grade} />
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('grades.card.range')}</dt>
                <dd className="tabular-nums">{rangeText(r)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('grades.card.percentage')}</dt>
                <dd>
                  <Percent value={r.percentage} />
                </dd>
              </div>
            </dl>
          </article>
        ),
      )}
      {cg.total && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-primary-subtle p-4 text-primary-subtle-foreground">
          <span className="text-subsection font-extrabold">{t('grades.table.total')}</span>
          <span className="text-subsection font-extrabold">
            <GradeValue value={cg.total.grade} /> <span className="text-caption font-semibold">/ {cg.total.maxGrade != null ? formatNumber(cg.total.maxGrade) : '—'}</span>
          </span>
        </div>
      )}
    </div>
  );
}

export function TableSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} className="h-11" />
      ))}
    </div>
  );
}

export function StudentGrades() {
  const { t } = useTranslation();
  const courses = useCourses();
  // `?course=<id>` (from a course page) preselects that course.
  const [params] = useSearchParams();
  const [courseId, setCourseId] = useState<string | null>(() => params.get('course'));
  useEffect(() => {
    if (!courseId && courses.data?.length) setCourseId(courses.data[0]!.id);
  }, [courseId, courses.data]);
  const grades = useGrades(courseId);
  const cg = useMemo(() => (grades.data ? (groupGrades(grades.data)[0] ?? null) : null), [grades.data]);
  const hasItems = !!cg && cg.items.length > 0;

  return (
    <>
      <GradesOfflineBanner />
      {courses.isError ? (
        <ErrorPanel error={courses.error} onRetry={() => void courses.refetch()} />
      ) : (
        <div className="flex flex-wrap items-end gap-4">
          {courses.isPending ? (
            <Skeleton className="h-16 w-full max-w-sm" />
          ) : (
            <SelectField
              label={t('grades.course')}
              value={courseId ?? ''}
              onChange={(e) => setCourseId(e.target.value)}
              containerClassName="w-full max-w-sm"
            >
              {(courses.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.shortName ? `${c.shortName} — ${c.title}` : c.title}
                </option>
              ))}
            </SelectField>
          )}
        </div>
      )}

      {hasItems && cg && (
        <section aria-label={t('grades.summary.label')} className="grid grid-cols-2 gap-4 md:max-w-xl">
          <SummaryTile
            value={cg.average != null ? formatNumber(cg.average, 1) : '—'}
            label={t('grades.summary.average')}
            icon={ChartColumnIcon}
            tint="green"
          />
          <SummaryTile
            value={t('grades.summary.gradedValue', { n: cg.gradedCount, m: cg.totalCount })}
            label={t('grades.summary.graded')}
            icon={TaskDone01Icon}
            tint="violet"
          />
        </section>
      )}

      <Panel aria-label={cg ? t('grades.table.caption', { course: cg.courseTitle }) : t('grades.title')}>
        {courses.data?.length === 0 ? (
          <EmptyState icon={ChartColumnIcon} title={t('grades.emptyTitle')} body={t('grades.noCourses')} />
        ) : grades.isPending || courses.isPending ? (
          <>
            <TableSkeleton />
            <LoadingHint />
          </>
        ) : grades.isError ? (
          <ErrorPanel error={grades.error} onRetry={() => void grades.refetch()} />
        ) : !hasItems || !cg ? (
          <EmptyState icon={ChartColumnIcon} title={t('grades.emptyTitle')} body={t('grades.empty')} />
        ) : (
          <>
            <GradesTable cg={cg} />
            <GradeCards cg={cg} />
          </>
        )}
      </Panel>
    </>
  );
}
