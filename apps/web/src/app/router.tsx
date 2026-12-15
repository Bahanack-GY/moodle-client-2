import { Navigate, Outlet, createBrowserRouter, createHashRouter, useLocation, type RouteObject } from 'react-router';
import { useAuth } from '../auth/AuthProvider.tsx';
import { SyncProvider } from '../sync/SyncProvider.tsx';
import { DownloadsProvider } from '../lib/downloads.tsx';
import { AppShell } from '../components/shell/AppShell.tsx';
import { NotFoundPage } from './NotFoundPage.tsx';
import { FullPageLoader } from './FullPageLoader.tsx';

function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoader />;
  if (status === 'anonymous') {
    const from = location.pathname + location.search;
    return <Navigate to={from && from !== '/' ? `/login?from=${encodeURIComponent(from)}` : '/login'} replace />;
  }
  return (
    <SyncProvider>
      <DownloadsProvider>
        <Outlet />
      </DownloadsProvider>
    </SyncProvider>
  );
}

function PublicOnly() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoader />;
  if (status === 'authenticated') {
    const from = new URLSearchParams(location.search).get('from');
    return <Navigate to={from && from.startsWith('/') && !from.startsWith('//') ? from : '/'} replace />;
  }
  return <Outlet />;
}

// Every screen is code-split (round 3): the entry chunk is the shell + vendors.
const adminPage = () => import('../features/admin/AdminPage.tsx').then((m) => ({ Component: m.AdminPage }));
const quizEditorPage = () => import('../features/authoring/QuizEditorPage.tsx').then((m) => ({ Component: m.QuizEditorPage }));
const assignmentEditorPage = () => import('../features/authoring/AssignmentEditorPage.tsx').then((m) => ({ Component: m.AssignmentEditorPage }));
const messagesPage = () => import('../features/messages/MessagesPage.tsx').then((m) => ({ Component: m.MessagesPage }));
// Self-registration (ADR-013): public sign-up pages, one chunk.
const registerPages = () => import('../features/registration/RegisterPages.tsx');

export const routes: RouteObject[] = [
  {
    element: <PublicOnly />,
    HydrateFallback: FullPageLoader,
    children: [
      { path: '/login', lazy: () => import('../features/login/LoginPage.tsx').then((m) => ({ Component: m.LoginPage })) },
      { path: '/register', lazy: () => registerPages().then((m) => ({ Component: m.RegisterChoicePage })) },
      { path: '/register/student', lazy: () => registerPages().then((m) => ({ Component: m.StudentSignupPage })) },
      { path: '/register/teacher', lazy: () => registerPages().then((m) => ({ Component: m.TeacherApplicationPage })) },
      { path: '/register/teacher/sent', lazy: () => registerPages().then((m) => ({ Component: m.ApplicationSentPage })) },
    ],
  },
  {
    element: <RequireAuth />,
    HydrateFallback: FullPageLoader,
    children: [
      {
        element: <AppShell />,
        children: [
          { index: true, path: '/', lazy: () => import('../features/dashboard/DashboardPage.tsx').then((m) => ({ Component: m.DashboardPage })) },
          { path: '/courses', lazy: () => import('../features/courses/CourseListPage.tsx').then((m) => ({ Component: m.CourseListPage })) },
          { path: '/courses/catalogue', lazy: () => import('../features/registration/CataloguePage.tsx').then((m) => ({ Component: m.CataloguePage })) },
          { path: '/courses/:courseId', lazy: () => import('../features/courses/CourseDetailPage.tsx').then((m) => ({ Component: m.CourseDetailPage })) },
          { path: '/assignments', lazy: () => import('../features/assignments/AssignmentsPage.tsx').then((m) => ({ Component: m.AssignmentsPage })) },
          { path: '/assignments/:assignmentId', lazy: () => import('../features/assignments/AssignmentDetailPage.tsx').then((m) => ({ Component: m.AssignmentDetailPage })) },
          { path: '/grades', lazy: () => import('../features/grades/GradesPage.tsx').then((m) => ({ Component: m.GradesPage })) },
          { path: '/calendar', lazy: () => import('../features/calendar/CalendarPage.tsx').then((m) => ({ Component: m.CalendarPage })) },
          { path: '/media', lazy: () => import('../features/media/MediaPage.tsx').then((m) => ({ Component: m.MediaPage })) },
          { path: '/messages', lazy: messagesPage },
          { path: '/messages/:conversationKey', lazy: messagesPage },
          { path: '/settings', lazy: () => import('../features/settings/SettingsPage.tsx').then((m) => ({ Component: m.SettingsPage })) },
          { path: '/quizzes', lazy: () => import('../features/quizzes/QuizListPage.tsx').then((m) => ({ Component: m.QuizListPage })) },
          { path: '/quizzes/:quizId', lazy: () => import('../features/quizzes/QuizPage.tsx').then((m) => ({ Component: m.QuizPage })) },
          { path: '/courses/:courseId/quizzes/new', lazy: quizEditorPage },
          { path: '/courses/:courseId/quizzes/:moduleId/edit', lazy: quizEditorPage },
          // Assignments (ADR-015); /assignments/:id stays the student / grading view.
          { path: '/courses/:courseId/assignments/new', lazy: assignmentEditorPage },
          { path: '/courses/:courseId/assignments/:moduleId/edit', lazy: assignmentEditorPage },
          // ADR-014: enrolment requests across courses (teachers, ADMIN, SUPERADMIN).
          { path: '/demandes', lazy: () => import('../features/registration/DemandesPage.tsx').then((m) => ({ Component: m.DemandesPage })) },
          { path: '/admin', lazy: adminPage },
          { path: '/admin/:section', lazy: adminPage },
          { path: '/profile', lazy: () => import('../features/profile/ProfilePage.tsx').then((m) => ({ Component: m.ProfilePage })) },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];

/** Packaged Electron may load the UI from file:// — hash routing works there. */
export function createAppRouter() {
  return typeof window !== 'undefined' && window.location.protocol === 'file:' ? createHashRouter(routes) : createBrowserRouter(routes);
}
