/**
 * Quiz list (ADR-006): every quiz of the user's courses, with where the
 * attempt stands and whether it can be taken offline.
 */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Add01Icon, Book02Icon, Quiz01Icon } from '@hugeicons/core-free-icons';
import { useCourses, useQuizzes } from '../../api/queries.ts';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Panel, Skeleton } from '../../components/ui/misc.tsx';
import { SelectField } from '../../components/ui/field.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { EmptyState, ErrorPanel, LoadingHint, OfflineBanner } from '../../components/ui/states.tsx';
import { useSync } from '../../sync/SyncProvider.tsx';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { Button } from '../../components/ui/button.tsx';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '../../components/ui/overlay.tsx';
import { QuizRow } from './shared.tsx';

export function QuizListPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [course, setCourse] = useState(params.get('course') ?? 'all');
  const quizzes = useQuizzes();
  const courses = useCourses();
  const { state: sync } = useSync();
  const { isTeacher } = useAuth();
  const navigate = useNavigate();
  const newQuiz = (courseId: string) => void navigate(`/courses/${encodeURIComponent(courseId)}/quizzes/new`);
  const teaching = courses.data ?? [];

  const list = (quizzes.data ?? []).filter((q) => course === 'all' || q.courseId === course);
  usePageTitle(t('quizzes.title'), quizzes.isSuccess ? t('quizzes.list.subtitle', { count: list.length }) : undefined);

  const courseOptions = (courses.data ?? []).filter((c) => (quizzes.data ?? []).some((q) => q.courseId === c.id));

  return (
    <>
      {sync.phase === 'offline' && <OfflineBanner savedAt={sync.lastSyncedAt} />}
      <div className="flex flex-wrap items-end gap-3">
        <SelectField
          label={t('quizzes.list.course')}
          leading={<Icon icon={Book02Icon} size={18} />}
          value={course}
          onChange={(e) => {
            setCourse(e.target.value);
            const next = new URLSearchParams(params);
            if (e.target.value === 'all') next.delete('course');
            else next.set('course', e.target.value);
            setParams(next, { replace: true });
          }}
          containerClassName="w-full sm:w-80"
        >
          <option value="all">{t('quizzes.list.allCourses')}</option>
          {courseOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </SelectField>
        {/* Teachers write quizzes: straight to the editor of the chosen course. */}
        {isTeacher && teaching.length > 0 && (
          <div className="sm:ms-auto">
            {course !== 'all' || teaching.length === 1 ? (
              <Button onClick={() => newQuiz(course !== 'all' ? course : teaching[0]!.id)}>
                <Icon icon={Add01Icon} />
                {t('quizzes.teacher.create')}
              </Button>
            ) : (
              <Menu>
                <MenuTrigger asChild>
                  <Button>
                    <Icon icon={Add01Icon} />
                    {t('quizzes.teacher.create')}
                  </Button>
                </MenuTrigger>
                <MenuContent>
                  <MenuLabel>{t('quizzes.teacher.createIn')}</MenuLabel>
                  {teaching.map((c) => (
                    <MenuItem key={c.id} icon={Book02Icon} onSelect={() => newQuiz(c.id)}>
                      {c.title}
                    </MenuItem>
                  ))}
                </MenuContent>
              </Menu>
            )}
          </div>
        )}
      </div>

      {quizzes.isPending ? (
        <Panel aria-busy="true" className="flex flex-col gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-16" />
          ))}
          <LoadingHint />
        </Panel>
      ) : quizzes.isError ? (
        <ErrorPanel error={quizzes.error} onRetry={() => void quizzes.refetch()} />
      ) : list.length === 0 ? (
        <Panel>
          <EmptyState
            icon={Quiz01Icon}
            title={course === 'all' ? t('quizzes.list.empty') : t('quizzes.list.emptyCourse')}
            body={course === 'all' ? t('quizzes.list.emptyBody') : undefined}
          />
        </Panel>
      ) : (
        <Panel className="p-2 sm:p-3">
          <ul aria-label={t('quizzes.list.listLabel')} className="flex flex-col divide-y divide-border">
            {list.map((q) => (
              <li key={q.id}>
                <QuizRow quiz={q} />
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
