import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { UserRole } from '@journal/shared-types';
import { AuthProvider } from './context/AuthContext.js';
import { AppShell } from './components/layout/AppShell.js';
import { ProtectedRoute } from './components/auth/ProtectedRoute.js';
import { PortalRoute } from './components/auth/PortalRoute.js';
import { SUBMISSION_PAGE_LIST } from './components/admin/submissions/pages.js';
import { ToastProvider } from './components/ui/Toast.js';

import { HomePage } from './pages/HomePage.js';

/**
 * Every page except the homepage is its own chunk, downloaded when it is first opened: a reader never downloads the
 * editorial or evaluator portals. The homepage stays in the main bundle because it is also pre-rendered
 * (src/prerender.tsx) and is the page most first visits land on.
 */
const JournalSettingsPage = lazy(() =>
  import('./pages/admin/archive/JournalSettingsPage.js').then((m) => ({
    default: m.JournalSettingsPage,
  })),
);
const VolumesPage = lazy(() =>
  import('./pages/admin/archive/VolumesPage.js').then((m) => ({ default: m.VolumesPage })),
);
const IssueBuilderPage = lazy(() =>
  import('./pages/admin/archive/IssueBuilderPage.js').then((m) => ({
    default: m.IssueBuilderPage,
  })),
);
const UnassignedPage = lazy(() =>
  import('./pages/admin/archive/UnassignedPage.js').then((m) => ({ default: m.UnassignedPage })),
);
const ConferencesListPage = lazy(() =>
  import('./pages/admin/ConferencesListPage.js').then((m) => ({ default: m.ConferencesListPage })),
);
const ConferenceBuilderPage = lazy(() =>
  import('./pages/admin/conferences/ConferenceBuilderPage.js').then((m) => ({
    default: m.ConferenceBuilderPage,
  })),
);
const AdminJournalsListPage = lazy(() =>
  import('./pages/admin/JournalsListPage.js').then((m) => ({ default: m.JournalsListPage })),
);
const JournalBuilderPage = lazy(() =>
  import('./pages/admin/journals/JournalBuilderPage.js').then((m) => ({
    default: m.JournalBuilderPage,
  })),
);
const ConferencesPage = lazy(() =>
  import('./pages/public/ConferencesPage.js').then((m) => ({ default: m.ConferencesPage })),
);
const ConferenceDetailPage = lazy(() =>
  import('./pages/public/ConferenceDetailPage.js').then((m) => ({
    default: m.ConferenceDetailPage,
  })),
);
const IssuePage = lazy(() =>
  import('./pages/public/IssuePage.js').then((m) => ({ default: m.IssuePage })),
);
const CurrentIssuePage = lazy(() =>
  import('./pages/public/CurrentIssuePage.js').then((m) => ({ default: m.CurrentIssuePage })),
);
const OnlineFirstPage = lazy(() =>
  import('./pages/public/OnlineFirstPage.js').then((m) => ({ default: m.OnlineFirstPage })),
);
const LegacySubmissionsRedirect = lazy(() =>
  import('./components/admin/submissions/LegacyRedirect.js').then((m) => ({
    default: m.LegacySubmissionsRedirect,
  })),
);
const SignInChooserPage = lazy(() =>
  import('./pages/auth/SignInChooserPage.js').then((m) => ({ default: m.SignInChooserPage })),
);
const AuthorLoginPage = lazy(() =>
  import('./pages/auth/AuthorLoginPage.js').then((m) => ({ default: m.AuthorLoginPage })),
);
const EvaluatorLoginPage = lazy(() =>
  import('./pages/auth/EvaluatorLoginPage.js').then((m) => ({ default: m.EvaluatorLoginPage })),
);
const AdminLoginPage = lazy(() =>
  import('./pages/auth/AdminLoginPage.js').then((m) => ({ default: m.AdminLoginPage })),
);
const RegisterPage = lazy(() =>
  import('./pages/auth/RegisterPage.js').then((m) => ({ default: m.RegisterPage })),
);
const VerifyEmailPage = lazy(() =>
  import('./pages/auth/VerifyEmailPage.js').then((m) => ({ default: m.VerifyEmailPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/auth/ForgotPasswordPage.js').then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  import('./pages/auth/ResetPasswordPage.js').then((m) => ({ default: m.ResetPasswordPage })),
);
const ConfirmEmailChangePage = lazy(() =>
  import('./pages/auth/ConfirmEmailChangePage.js').then((m) => ({
    default: m.ConfirmEmailChangePage,
  })),
);
const AcceptInvitationPage = lazy(() =>
  import('./pages/auth/AcceptInvitationPage.js').then((m) => ({ default: m.AcceptInvitationPage })),
);
const UnauthorizedPage = lazy(() =>
  import('./pages/UnauthorizedPage.js').then((m) => ({ default: m.UnauthorizedPage })),
);
const ArchivePage = lazy(() =>
  import('./pages/public/ArchivePage.js').then((m) => ({ default: m.ArchivePage })),
);
const ArticlePage = lazy(() =>
  import('./pages/public/ArticlePage.js').then((m) => ({ default: m.ArticlePage })),
);
const JournalsListPage = lazy(() =>
  import('./pages/public/JournalsListPage.js').then((m) => ({ default: m.JournalsListPage })),
);
const BecomeEvaluatorPage = lazy(() =>
  import('./pages/public/BecomeEvaluatorPage.js').then((m) => ({ default: m.BecomeEvaluatorPage })),
);
const EvaluatorInvitationPage = lazy(() =>
  import('./pages/evaluator/EvaluatorInvitationPage.js').then((m) => ({
    default: m.EvaluatorInvitationPage,
  })),
);
const EvaluatorCommitteeInvitationPage = lazy(() =>
  import('./pages/evaluator/EvaluatorCommitteeInvitationPage.js').then((m) => ({
    default: m.EvaluatorCommitteeInvitationPage,
  })),
);
const AuthorDashboardPage = lazy(() =>
  import('./pages/portals/AuthorDashboardPage.js').then((m) => ({
    default: m.AuthorDashboardPage,
  })),
);
const NewJournalSubmissionPage = lazy(() =>
  import('./pages/papers/NewJournalSubmissionPage.js').then((m) => ({
    default: m.NewJournalSubmissionPage,
  })),
);
const NewConferenceSubmissionPage = lazy(() =>
  import('./pages/papers/NewConferenceSubmissionPage.js').then((m) => ({
    default: m.NewConferenceSubmissionPage,
  })),
);
const PaperListPage = lazy(() =>
  import('./pages/papers/PaperListPage.js').then((m) => ({ default: m.PaperListPage })),
);
const PaperDetailPage = lazy(() =>
  import('./pages/papers/PaperDetailPage.js').then((m) => ({ default: m.PaperDetailPage })),
);
const PublicationFeePage = lazy(() =>
  import('./pages/papers/PublicationFeePage.js').then((m) => ({ default: m.PublicationFeePage })),
);
const RevisionSubmissionPage = lazy(() =>
  import('./pages/papers/RevisionSubmissionPage.js').then((m) => ({
    default: m.RevisionSubmissionPage,
  })),
);
const RevisionComparePage = lazy(() =>
  import('./pages/papers/RevisionComparePage.js').then((m) => ({ default: m.RevisionComparePage })),
);
const AuthorProfilePage = lazy(() =>
  import('./pages/author/AuthorProfilePage.js').then((m) => ({ default: m.AuthorProfilePage })),
);
const EvaluatorDashboardPage = lazy(() =>
  import('./pages/portals/EvaluatorDashboardPage.js').then((m) => ({
    default: m.EvaluatorDashboardPage,
  })),
);
const EvaluatorAssignmentsPage = lazy(() =>
  import('./pages/evaluator/EvaluatorAssignmentsPage.js').then((m) => ({
    default: m.EvaluatorAssignmentsPage,
  })),
);
const EvaluatorReviewPage = lazy(() =>
  import('./pages/evaluator/EvaluatorReviewPage.js').then((m) => ({
    default: m.EvaluatorReviewPage,
  })),
);
const EvaluatorHistoryPage = lazy(() =>
  import('./pages/evaluator/EvaluatorHistoryPage.js').then((m) => ({
    default: m.EvaluatorHistoryPage,
  })),
);
const EvaluatorProfilePage = lazy(() =>
  import('./pages/evaluator/EvaluatorProfilePage.js').then((m) => ({
    default: m.EvaluatorProfilePage,
  })),
);
const AdminDashboardPage = lazy(() =>
  import('./pages/admin/AdminDashboardPage.js').then((m) => ({ default: m.AdminDashboardPage })),
);
const AdminSecurityPage = lazy(() =>
  import('./pages/admin/AdminSecurityPage.js').then((m) => ({ default: m.AdminSecurityPage })),
);
const AdminUsersPage = lazy(() =>
  import('./pages/admin/AdminUsersPage.js').then((m) => ({ default: m.AdminUsersPage })),
);
const AdminAnalyticsPage = lazy(() =>
  import('./pages/admin/AdminAnalyticsPage.js').then((m) => ({ default: m.AdminAnalyticsPage })),
);
const AdminPapersPage = lazy(() =>
  import('./pages/admin/AdminPapersPage.js').then((m) => ({ default: m.AdminPapersPage })),
);
const AdminPaperDetailPage = lazy(() =>
  import('./pages/admin/AdminPaperDetailPage.js').then((m) => ({
    default: m.AdminPaperDetailPage,
  })),
);
const AdminEvaluatorsPage = lazy(() =>
  import('./pages/admin/AdminEvaluatorsPage.js').then((m) => ({ default: m.AdminEvaluatorsPage })),
);
const AdminApplicationsPage = lazy(() =>
  import('./pages/admin/AdminApplicationsPage.js').then((m) => ({
    default: m.AdminApplicationsPage,
  })),
);
const AdminPaymentsPage = lazy(() =>
  import('./pages/admin/AdminPaymentsPage.js').then((m) => ({ default: m.AdminPaymentsPage })),
);
const AdminProductionPage = lazy(() =>
  import('./pages/admin/AdminProductionPage.js').then((m) => ({ default: m.AdminProductionPage })),
);
const AdminAuditLogPage = lazy(() =>
  import('./pages/admin/AdminAuditLogPage.js').then((m) => ({ default: m.AdminAuditLogPage })),
);
const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage.js').then((m) => ({ default: m.NotificationsPage })),
);
const AccountSecurityPage = lazy(() =>
  import('./pages/AccountSecurityPage.js').then((m) => ({ default: m.AccountSecurityPage })),
);
const AboutPage = lazy(() =>
  import('./pages/public/AboutPage.js').then((m) => ({ default: m.AboutPage })),
);
const ContactPage = lazy(() =>
  import('./pages/public/ContactPage.js').then((m) => ({ default: m.ContactPage })),
);
const PrivacyPage = lazy(() =>
  import('./pages/public/PrivacyPage.js').then((m) => ({ default: m.PrivacyPage })),
);
const GuidelinesPage = lazy(() =>
  import('./pages/public/GuidelinesPage.js').then((m) => ({ default: m.GuidelinesPage })),
);
const NotFoundPage = lazy(() =>
  import('./pages/public/NotFoundPage.js').then((m) => ({ default: m.NotFoundPage })),
);

/** A full screen tall while the page's code arrives, so the footer stays out of view and never jumps. */
const PageLoading: React.FC = () => (
  <div role="status" className="min-h-screen">
    <span className="sr-only">Loading page…</span>
  </div>
);

const AUTHOR = [UserRole.AUTHOR];
const EVALUATOR = [UserRole.EVALUATOR];
const ADMIN = [UserRole.ADMIN];

export const App: React.FC = () => {
  return (
    // Address changes apply at once: as transitions (the v7 default), filters kept in the address lag behind the form.
    <BrowserRouter useTransitions={false}>
      <ToastProvider>
        <AuthProvider>
          <AppShell>
            <Suspense fallback={<PageLoading />}>
              <Routes>
                {/* Public Routes */}
                <Route path="/" element={<HomePage />} />
                {/* One backend, separate entry pages per audience */}
                <Route path="/login" element={<SignInChooserPage />} />
                <Route path="/author/login" element={<AuthorLoginPage />} />
                <Route path="/author/register" element={<RegisterPage />} />
                <Route path="/evaluator/login" element={<EvaluatorLoginPage />} />
                <Route path="/evaluator/accept-invitation" element={<AcceptInvitationPage />} />
                <Route path="/admin/login" element={<AdminLoginPage />} />
                {/* Legacy URLs (links already sent by e-mail keep working) */}
                <Route path="/register" element={<Navigate to="/author/register" replace />} />
                <Route
                  path="/accept-invitation"
                  element={<Navigate to="/evaluator/accept-invitation" replace />}
                />
                <Route path="/verify-email" element={<VerifyEmailPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/confirm-email-change" element={<ConfirmEmailChangePage />} />
                <Route path="/unauthorized" element={<UnauthorizedPage />} />
                <Route path="/archive" element={<ArchivePage />} />
                <Route path="/conferences" element={<ConferencesPage />} />
                <Route path="/conferences/:slug" element={<ConferenceDetailPage />} />
                <Route path="/become-an-evaluator" element={<BecomeEvaluatorPage />} />
                <Route path="/about" element={<AboutPage />} />
                <Route path="/contact" element={<ContactPage />} />
                <Route path="/privacy" element={<PrivacyPage />} />
                <Route path="/guidelines" element={<GuidelinesPage />} />
                {/* static paths win over '/archive/:identifier' */}
                <Route path="/archive/current-issue" element={<CurrentIssuePage />} />
                <Route path="/archive/online-first" element={<OnlineFirstPage />} />
                <Route path="/archive/issues" element={<Navigate to="/archive" replace />} />
                <Route path="/archive/issues/:issueId" element={<IssuePage />} />
                <Route path="/archive/:identifier" element={<ArticlePage />} />
                {/* Multi-journal support (AGENTS.md §3.6, chunk 2): the same pages, any journal by slug. */}
                <Route path="/journals" element={<JournalsListPage />} />
                <Route path="/journals/:journalSlug/archive" element={<ArchivePage />} />
                <Route
                  path="/journals/:journalSlug/archive/current-issue"
                  element={<CurrentIssuePage />}
                />
                <Route
                  path="/journals/:journalSlug/archive/online-first"
                  element={<OnlineFirstPage />}
                />
                <Route
                  path="/journals/:journalSlug/archive/issues"
                  element={<Navigate to="../archive" replace />}
                />
                <Route
                  path="/journals/:journalSlug/archive/issues/:issueId"
                  element={<IssuePage />}
                />
                <Route
                  path="/journals/:journalSlug/archive/:identifier"
                  element={<ArticlePage />}
                />
                <Route path="/evaluator/invitations/:token" element={<EvaluatorInvitationPage />} />
                <Route
                  path="/evaluator/pc-invitations/:token"
                  element={<EvaluatorCommitteeInvitationPage />}
                />

                {/* Shared authenticated */}
                <Route
                  path="/notifications"
                  element={
                    <ProtectedRoute>
                      <NotificationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/account-security"
                  element={
                    <ProtectedRoute>
                      <AccountSecurityPage />
                    </ProtectedRoute>
                  }
                />

                {/* Author Portal */}
                <Route
                  path="/author"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <AuthorDashboardPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/profile"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <AuthorProfilePage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/papers"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <PaperListPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/papers/new"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <Navigate to="/author" replace />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/submit/journal"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <NewJournalSubmissionPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/submit/conference"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <NewConferenceSubmissionPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/papers/:paperId"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <PaperDetailPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/papers/:paperId/pay"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <PublicationFeePage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/papers/:paperId/compare"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <RevisionComparePage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/papers/:paperId/revision"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <RevisionSubmissionPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/author/*"
                  element={
                    <PortalRoute roles={AUTHOR}>
                      <AuthorDashboardPage />
                    </PortalRoute>
                  }
                />

                {/* Reviewer Portal */}
                <Route
                  path="/evaluator"
                  element={
                    <PortalRoute roles={EVALUATOR}>
                      <EvaluatorDashboardPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/evaluator/assignments"
                  element={
                    <PortalRoute roles={EVALUATOR}>
                      <EvaluatorAssignmentsPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/evaluator/history"
                  element={
                    <PortalRoute roles={EVALUATOR}>
                      <EvaluatorHistoryPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/evaluator/profile"
                  element={
                    <PortalRoute roles={EVALUATOR}>
                      <EvaluatorProfilePage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/evaluator/assignments/:assignmentId"
                  element={
                    <PortalRoute roles={EVALUATOR}>
                      <EvaluatorReviewPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/evaluator/*"
                  element={
                    <PortalRoute roles={EVALUATOR}>
                      <EvaluatorDashboardPage />
                    </PortalRoute>
                  }
                />

                {/* Editorial / Admin Portal */}
                <Route
                  path="/admin"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminDashboardPage />
                    </PortalRoute>
                  }
                />
                {/* the four workflow pages of Submissions; static paths win over '/admin/papers/:paperId' */}
                {SUBMISSION_PAGE_LIST.map((page) => (
                  <Route
                    key={page.id}
                    path={page.path}
                    element={
                      <PortalRoute roles={ADMIN}>
                        <AdminPapersPage pageId={page.id} />
                      </PortalRoute>
                    }
                  />
                ))}
                {/* addresses used by older notifications and bookmarks */}
                <Route path="/admin/submissions" element={<LegacySubmissionsRedirect />} />
                <Route path="/admin/submissions/:paperId" element={<LegacySubmissionsRedirect />} />
                <Route
                  path="/admin/papers/:paperId"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminPaperDetailPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/archive"
                  element={<Navigate to="/admin/archive/issues" replace />}
                />
                <Route
                  path="/admin/conferences"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <ConferencesListPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/conferences/:conferenceId"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <ConferenceBuilderPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/journals"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminJournalsListPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/journals/:journalId"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <JournalBuilderPage />
                    </PortalRoute>
                  }
                />
                {(
                  [
                    ['/admin/archive/settings', <JournalSettingsPage key="settings" />],
                    ['/admin/archive/issues', <VolumesPage key="volumes" />],
                    ['/admin/archive/issues/:issueId', <IssueBuilderPage key="builder" />],
                    ['/admin/archive/unassigned', <UnassignedPage key="unassigned" />],
                  ] as const
                ).map(([path, page]) => (
                  <Route
                    key={path}
                    path={path}
                    element={<PortalRoute roles={ADMIN}>{page}</PortalRoute>}
                  />
                ))}
                <Route
                  path="/admin/analytics"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminAnalyticsPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/users"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminUsersPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/security"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminSecurityPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/evaluators"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminEvaluatorsPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/applications"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminApplicationsPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/production"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminProductionPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/payments"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminPaymentsPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/audit-logs"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminAuditLogPage />
                    </PortalRoute>
                  }
                />
                <Route
                  path="/admin/*"
                  element={
                    <PortalRoute roles={ADMIN}>
                      <AdminDashboardPage />
                    </PortalRoute>
                  }
                />

                {/* Fallback */}
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </AppShell>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
};

export default App;
