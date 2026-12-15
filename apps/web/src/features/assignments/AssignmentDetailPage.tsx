/**
 * /assignments/:id — student submission view or teacher grading view.
 * The page <h1> is the assignment name (rendered by the shell header).
 */
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft01Icon, AssignmentsIcon } from '@hugeicons/core-free-icons';
import type { AssignmentView } from '../../api/types.ts';
import { useAssignment } from '../../api/queries.ts';
import { isApiError } from '../../api/client.ts';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { Icon } from '../../components/ui/icon.tsx';
import { Panel, Skeleton } from '../../components/ui/misc.tsx';
import { EmptyState, ErrorPanel, LoadingHint } from '../../components/ui/states.tsx';
import { StudentAssignmentView } from './StudentAssignment.tsx';
import { GradingView } from './GradingView.tsx';

function Breadcrumb({ a }: { a: AssignmentView | undefined }) {
  const { t } = useTranslation();
  const { isTeacher } = useAuth();
  return (
    <nav aria-label={t('assignments.detail.breadcrumb')}>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm">
        <li>
          <Link
            to="/assignments"
            className="-ms-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 font-semibold text-primary hover:underline"
          >
            <Icon icon={ArrowLeft01Icon} size={18} />
            {isTeacher ? t('assignments.toGradeTitle') : t('assignments.title')}
          </Link>
        </li>
        {a && (
          <>
            <li aria-hidden="true" className="text-muted-foreground">
              ›
            </li>
            <li className="text-muted-foreground">{a.courseShortName ?? a.courseTitle}</li>
            <li aria-hidden="true" className="text-muted-foreground">
              ›
            </li>
            <li aria-current="page" className="min-w-0 max-w-full truncate font-semibold sm:max-w-md">
              {a.name}
            </li>
          </>
        )}
      </ol>
    </nav>
  );
}

export function AssignmentDetailPage() {
  const { t } = useTranslation();
  const { assignmentId = '' } = useParams();
  const { isTeacher } = useAuth();
  const q = useAssignment(assignmentId);
  const a = q.data;
  usePageTitle(a?.name ?? t('assignments.title'), a ? `${a.courseShortName ? `${a.courseShortName} · ` : ''}${a.courseTitle}` : undefined);

  return (
    <>
      <Breadcrumb a={a} />
      {q.isPending ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="flex flex-col gap-5 lg:col-span-2">
            <Skeleton className="h-48 rounded-3xl" />
            <Skeleton className="h-72 rounded-3xl" />
          </div>
          <Skeleton className="h-56 rounded-3xl" />
          <LoadingHint />
        </div>
      ) : q.isError ? (
        isApiError(q.error) && q.error.status === 404 ? (
          <Panel>
            <EmptyState icon={AssignmentsIcon} title={t('assignments.detail.notFound')} />
          </Panel>
        ) : (
          <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />
        )
      ) : a ? (
        isTeacher ? (
          <GradingView a={a} />
        ) : (
          <StudentAssignmentView key={a.id} a={a} />
        )
      ) : null}
    </>
  );
}
