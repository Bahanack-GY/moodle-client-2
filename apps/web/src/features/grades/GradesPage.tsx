import { useTranslation } from 'react-i18next';
import { usePageTitle } from '../../components/shell/page-title.tsx';
import { useAuth } from '../../auth/AuthProvider.tsx';
import { StudentGrades } from './StudentGrades.tsx';
import { TeacherGradebook } from './TeacherGradebook.tsx';

/** Gradebook (spec §5.7) — read-only in Phase 2 (decision 6). */
export function GradesPage() {
  const { t } = useTranslation();
  const { isTeacher } = useAuth();
  usePageTitle(t('grades.title'));
  return isTeacher ? <TeacherGradebook /> : <StudentGrades />;
}
