/**
 * Quiz page for the course's teacher: teachers write quizzes, they don't take
 * them. Instead of the player: the edit action, and the students' results
 * (read from the gradebook — the quiz's grade item has the quiz's name).
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ChartColumnIcon, InformationCircleIcon, PencilEdit02Icon, UserGroupIcon } from '@hugeicons/core-free-icons';
import type { CourseDetailDto, QuizDto } from '@mc/types';
import { useCourse, useGradebook } from '../../api/queries.ts';
import { buttonVariants } from '../../components/ui/button.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Avatar, Chip, Panel, PanelHeader, Segmented, Skeleton } from '../../components/ui/misc.tsx';
import { EmptyState, ErrorPanel } from '../../components/ui/states.tsx';
import { formatNumber } from '../../lib/format.ts';
import { SearchInput } from '../courses/SearchInput.tsx';

type Filter = 'all' | 'done' | 'todo';

/** The quiz's module in the course outline (the editor is keyed by module id). */
function quizModuleId(course: CourseDetailDto | undefined, quiz: QuizDto): string | null {
  for (const s of course?.sections ?? []) {
    const m = s.modules.find((x) => x.modType === 'quiz' && x.name === quiz.name);
    if (m) return m.id;
  }
  return null;
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function TeacherQuizActions({ quiz }: { quiz: QuizDto }) {
  const { t } = useTranslation();
  const course = useCourse(quiz.courseId).data;
  const moduleId = course?.canEdit ? quizModuleId(course, quiz) : null;
  return (
    <Panel className="flex flex-col gap-4">
      <p className="flex items-start gap-2 text-body-sm text-muted-foreground">
        <Icon icon={InformationCircleIcon} size={18} className="mt-0.5 shrink-0" />
        {t('quizzes.teacher.hint')}
      </p>
      <div className="flex flex-wrap gap-2">
        {moduleId && (
          <Link
            to={`/courses/${encodeURIComponent(quiz.courseId)}/quizzes/${encodeURIComponent(moduleId)}/edit`}
            className={buttonVariants({ variant: 'primary' })}
          >
            <Icon icon={PencilEdit02Icon} />
            {t('quizzes.teacher.edit')}
          </Link>
        )}
        <Link to={`/grades?course=${encodeURIComponent(quiz.courseId)}`} className={buttonVariants({ variant: 'outline' })}>
          <Icon icon={ChartColumnIcon} />
          {t('quizzes.teacher.gradebook')}
        </Link>
      </div>
    </Panel>
  );
}

export function TeacherQuizResults({ quiz }: { quiz: QuizDto }) {
  const { t } = useTranslation();
  const book = useGradebook(quiz.courseId);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');

  const rows = useMemo(() => {
    const data = book.data;
    if (!data) return null;
    const item = data.items.find((i) => i.name === quiz.name);
    return data.students
      .map((s) => ({ id: s.id, name: s.name, grade: item ? (s.grades[item.id] ?? null) : null }))
      .sort((a, b) => (a.grade == null) === (b.grade == null) ? a.name.localeCompare(b.name, 'fr') : a.grade == null ? 1 : -1);
  }, [book.data, quiz.name]);

  const done = (rows ?? []).filter((r) => r.grade != null);
  const grades = done.map((r) => r.grade!);
  const avg = grades.length ? grades.reduce((a, b) => a + b, 0) / grades.length : null;
  const max = quiz.maxGrade;
  const term = fold(search.trim());
  const shown = (rows ?? []).filter(
    (r) => (filter === 'all' || (filter === 'done') === (r.grade != null)) && (!term || fold(r.name).includes(term)),
  );

  return (
    <Panel aria-labelledby="quiz-results" className="flex flex-col gap-4">
      <PanelHeader id="quiz-results" title={t('quizzes.teacher.results')} />
      {book.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-20" />
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12" />
          ))}
        </div>
      ) : book.isError ? (
        <ErrorPanel error={book.error} onRetry={() => void book.refetch()} />
      ) : !rows || rows.length === 0 ? (
        <EmptyState icon={UserGroupIcon} title={t('quizzes.teacher.noStudents')} className="py-6" />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { k: 'completed', label: t('quizzes.teacher.stat.completed'), v: t('quizzes.teacher.completedValue', { done: done.length, count: rows.length }) },
              { k: 'average', label: t('quizzes.teacher.stat.average'), v: avg == null ? '—' : t('quizzes.teacher.outOf', { value: formatNumber(avg, 1), max: formatNumber(max) }) },
              { k: 'best', label: t('quizzes.teacher.stat.best'), v: grades.length ? t('quizzes.teacher.outOf', { value: formatNumber(Math.max(...grades)), max: formatNumber(max) }) : '—' },
              { k: 'lowest', label: t('quizzes.teacher.stat.lowest'), v: grades.length ? t('quizzes.teacher.outOf', { value: formatNumber(Math.min(...grades)), max: formatNumber(max) }) : '—' },
            ].map((s) => (
              <div key={s.k} className="flex flex-col gap-1 rounded-2xl bg-muted p-3">
                <dt className="text-caption text-muted-foreground">{s.label}</dt>
                <dd className="text-body font-bold tabular-nums">{s.v}</dd>
              </div>
            ))}
          </dl>

          {done.length === 0 && (
            <p className="text-body-sm text-muted-foreground">{t('quizzes.teacher.noResultsBody')}</p>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Segmented<Filter>
              label={t('quizzes.teacher.filterLabel')}
              value={filter}
              onChange={setFilter}
              className="grid grid-cols-3 rounded-2xl sm:inline-flex"
              options={[
                { value: 'all', label: t('quizzes.teacher.filterAll', { count: rows.length }) },
                { value: 'done', label: t('quizzes.teacher.filterDone', { count: done.length }) },
                { value: 'todo', label: t('quizzes.teacher.filterTodo', { count: rows.length - done.length }) },
              ]}
            />
            <SearchInput
              label={t('quizzes.teacher.search')}
              placeholder={t('quizzes.teacher.searchPlaceholder')}
              value={search}
              onChange={setSearch}
              className="w-full sm:w-64"
            />
          </div>

          {shown.length === 0 ? (
            <p className="py-2 text-body-sm text-muted-foreground">{t('quizzes.teacher.noMatch')}</p>
          ) : (
            // A whole class scrolls inside the panel, not the page.
            <ul
              aria-label={t('quizzes.teacher.listLabel')}
              tabIndex={0}
              className="-mx-1 flex max-h-[28rem] flex-col divide-y divide-border overflow-y-auto overscroll-contain px-1"
            >
              {shown.map((r) => (
                <li key={r.id} className="flex min-h-14 items-center gap-3 py-2">
                  <Avatar name={r.name} size={36} />
                  <span className="min-w-0 flex-1 truncate text-body font-semibold">{r.name}</span>
                  {r.grade == null ? (
                    <Chip tone="neutral">{t('quizzes.teacher.notDone')}</Chip>
                  ) : (
                    <span className="text-body font-bold tabular-nums">
                      {t('quizzes.teacher.outOf', { value: formatNumber(r.grade), max: formatNumber(max) })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}
