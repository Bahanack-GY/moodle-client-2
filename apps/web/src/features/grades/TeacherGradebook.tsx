/**
 * Teacher gradebook (spec §5.7), read-only in Phase 2 (decision 6): grading
 * happens in the assignment grading screen, so graded cells link there.
 * Students × items in a keyboard-scrollable region with sticky header + first column.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ChartColumnIcon, Download04Icon, InformationCircleIcon, Search01Icon } from '@hugeicons/core-free-icons';
import type { GradebookOverviewDto } from '@mc/types';
import { useCourses, useGradebook } from '../../api/queries.ts';
import { useSync } from '../../sync/SyncProvider.tsx';
import { formatNumber } from '../../lib/format.ts';
import { Icon } from '../../components/ui/icon.tsx';
import { Button } from '../../components/ui/button.tsx';
import { SelectField, TextField } from '../../components/ui/field.tsx';
import { Panel, Skeleton } from '../../components/ui/misc.tsx';
import { Tooltip } from '../../components/ui/overlay.tsx';
import { EmptyState, ErrorPanel, LoadingHint } from '../../components/ui/states.tsx';
import { GradeValue, TableSkeleton } from './StudentGrades.tsx';
import { GradesOfflineBanner } from './GradesOfflineBanner.tsx';

type Student = GradebookOverviewDto['students'][number];

/** CSV with ";" (what French spreadsheet apps expect) and a BOM for accents. */
export function buildCsv(data: GradebookOverviewDto, students: Student[], headers: { student: string; group: string; total: string }): string {
  const esc = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const num = (v: number | null) => (v == null ? '' : formatNumber(v, 2));
  const head = [headers.student, headers.group, ...data.items.map((i) => `${i.name} (/${i.max})`), headers.total];
  const lines = students.map((s) => [s.name, s.group ?? '', ...data.items.map((i) => num(s.grades[i.id] ?? null)), num(s.total)]);
  return '﻿' + [head, ...lines].map((row) => row.map((c) => esc(String(c))).join(';')).join('\r\n');
}

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TeacherGradebook() {
  const { t } = useTranslation();
  const { online } = useSync();
  const courses = useCourses();
  // `?course=<id>` (from a course page) preselects that course.
  const [params] = useSearchParams();
  const [courseId, setCourseId] = useState<string | null>(() => params.get('course'));
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('');
  useEffect(() => {
    if (!courseId && courses.data?.length) setCourseId(courses.data[0]!.id);
  }, [courseId, courses.data]);
  const book = useGradebook(courseId);

  const groups = useMemo(
    () => [...new Set((book.data?.students ?? []).map((s) => s.group).filter((g): g is string => !!g))].sort(),
    [book.data],
  );
  const students = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (book.data?.students ?? []).filter((st) => (!s || st.name.toLowerCase().includes(s)) && (!group || st.group === group));
  }, [book.data, q, group]);

  const exportCsv = () => {
    if (!book.data) return;
    const csv = buildCsv(book.data, students, {
      student: t('grades.teacher.student'),
      group: t('grades.teacher.group'),
      total: t('grades.teacher.total'),
    });
    const course = courses.data?.find((c) => c.id === courseId);
    downloadCsv(`notes-${(course?.shortName ?? course?.title ?? 'cours').replace(/\s+/g, '-')}.csv`, csv);
    toast.success(t('grades.teacher.exportDone'));
  };

  const exportBtn = online ? (
    <Button variant="outline" onClick={exportCsv} disabled={!book.data}>
      <Icon icon={Download04Icon} size={18} />
      {t('grades.teacher.exportCsv')}
    </Button>
  ) : (
    <Tooltip content={t('common.unavailableOffline')}>
      <Button variant="outline" aria-disabled="true" aria-describedby="csv-offline">
        <Icon icon={Download04Icon} size={18} />
        {t('grades.teacher.exportCsv')}
        <span id="csv-offline" className="sr-only">
          {t('common.unavailableOffline')}
        </span>
      </Button>
    </Tooltip>
  );

  return (
    <>
      <GradesOfflineBanner />
      {courses.isError ? (
        <ErrorPanel error={courses.error} onRetry={() => void courses.refetch()} />
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          {courses.isPending ? (
            <Skeleton className="h-16 w-full max-w-xs" />
          ) : (
            <SelectField
              label={t('grades.course')}
              value={courseId ?? ''}
              onChange={(e) => setCourseId(e.target.value)}
              containerClassName="w-full sm:w-96"
            >
              {(courses.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.shortName ? `${c.shortName} — ${c.title}` : c.title}
                </option>
              ))}
            </SelectField>
          )}
          <TextField
            label={t('grades.teacher.searchLabel')}
            placeholder={t('grades.teacher.searchPlaceholder')}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            containerClassName="w-full sm:w-64"
            trailing={
              <span className="inline-flex size-11 items-center justify-center text-muted-foreground">
                <Icon icon={Search01Icon} />
              </span>
            }
          />
          {groups.length > 0 && (
            <SelectField label={t('grades.teacher.group')} value={group} onChange={(e) => setGroup(e.target.value)} containerClassName="w-full sm:w-48">
              <option value="">{t('grades.teacher.allGroups')}</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </SelectField>
          )}
          <div className="sm:ms-auto">{exportBtn}</div>
        </div>
      )}

      <p className="flex items-start gap-2 text-caption text-muted-foreground">
        <Icon icon={InformationCircleIcon} size={16} className="mt-px shrink-0" />
        {t('grades.teacher.readOnly')}
      </p>
      {book.data && (
        // Sparse grids (most cells "—") stay easy to read with the totals up front.
        <p className="text-body-sm font-semibold">
          {t('grades.teacher.summary', {
            count: book.data.students.reduce((n, st) => n + Object.values(st.grades).filter((v) => v != null).length, 0),
            students: book.data.students.length,
          })}
        </p>
      )}

      <Panel as="div" className="p-3 sm:p-4">
        {courses.data?.length === 0 ? (
          <EmptyState icon={ChartColumnIcon} title={t('grades.emptyTitle')} body={t('grades.noCourses')} />
        ) : book.isPending || courses.isPending ? (
          <>
            <TableSkeleton />
            <LoadingHint />
          </>
        ) : book.isError ? (
          <ErrorPanel error={book.error} onRetry={() => void book.refetch()} />
        ) : !book.data || book.data.items.length === 0 || book.data.students.length === 0 ? (
          <EmptyState icon={ChartColumnIcon} title={t('grades.emptyTitle')} body={t('grades.empty')} />
        ) : students.length === 0 ? (
          <EmptyState icon={Search01Icon} title={t('grades.teacher.noStudents')} />
        ) : (
          <div
            role="region"
            aria-label={t('grades.teacher.gridLabel', { course: book.data.courseTitle })}
            tabIndex={0}
            className="max-h-[70dvh] overflow-auto rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <table className="w-max min-w-full border-separate border-spacing-0 text-body-sm">
              <caption className="sr-only">{t('grades.teacher.gridLabel', { course: book.data.courseTitle })}</caption>
              <thead>
                <tr>
                  <th scope="col" className="sticky start-0 top-0 z-20 min-w-32 border-b md:min-w-48 border-border bg-card px-3 py-3 text-start text-caption font-semibold text-muted-foreground">
                    {t('grades.teacher.student')}
                  </th>
                  {book.data.items.map((it) => (
                    <th
                      key={it.id}
                      scope="col"
                      className="sticky top-0 z-10 max-w-40 min-w-28 border-b border-border bg-card px-3 py-3 text-end align-bottom text-caption font-semibold text-muted-foreground"
                    >
                      <span className="line-clamp-3">{it.name}</span>
                      <span className="block font-normal tabular-nums">{t('grades.teacher.max', { max: it.max })}</span>
                    </th>
                  ))}
                  <th scope="col" className="sticky top-0 z-10 min-w-24 border-b border-border bg-card px-3 py-3 text-end align-bottom text-caption font-bold text-foreground">
                    {t('grades.teacher.total')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => (
                  <tr key={s.id} className="group">
                    <th scope="row" className="sticky start-0 z-10 border-b border-border bg-card px-3 py-2 text-start font-semibold group-hover:bg-muted">
                      <span className="block">{s.name}</span>
                      {s.group && <span className="block text-caption font-normal text-muted-foreground">{s.group}</span>}
                    </th>
                    {book.data!.items.map((it) => {
                      const v = s.grades[it.id] ?? null;
                      return (
                        <td key={it.id} className="border-b border-border px-1 py-1 text-end group-hover:bg-muted">
                          {it.assignmentId ? (
                            <Link
                              to={`/assignments/${it.assignmentId}`}
                              aria-label={`${v == null ? t('grades.teacher.noGrade') : formatNumber(v, 2)} — ${t('grades.teacher.gradeLink', { item: it.name, student: s.name })}`}
                              className="inline-flex min-h-11 min-w-16 items-center justify-end rounded-md px-2 font-semibold text-foreground underline-offset-4 hover:bg-primary-subtle hover:underline"
                            >
                              <GradeValue value={v} />
                            </Link>
                          ) : (
                            <span className="inline-flex min-h-11 items-center px-2 font-semibold text-foreground">
                              <GradeValue value={v} />
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td className="border-b border-border px-3 py-2 text-end font-extrabold group-hover:bg-muted">
                      <GradeValue value={s.total} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
