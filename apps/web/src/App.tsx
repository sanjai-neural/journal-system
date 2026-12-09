import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { UserRole } from '@journal/shared-types';
import { AuthProvider } from './context/AuthContext.js';
import { AppShell } from './components/layout/AppShell.js';
import { ProtectedRoute } from './components/auth/ProtectedRoute.js';
import { PortalRoute } from './components/auth/PortalRoute.js';
import { JournalSettingsPage } from './pages/admin/archive/JournalSettingsPage.js';
import { VolumesPage } from './pages/admin/archive/VolumesPage.js';
import { IssueBuilderPage } from './pages/admin/archive/IssueBuilderPage.js';
import { UnassignedPage } from './pages/admin/archive/UnassignedPage.js';
import { ConferencesListPage } from './pages/admin/ConferencesListPage.js';
import { ConferenceBuilderPage } from './pages/admin/conferences/ConferenceBuilderPage.js';
import { JournalsListPage as AdminJournalsListPage } from './pages/admin/JournalsListPage.js';
import { JournalBuilderPage } from './pages/admin/journals/JournalBuilderPage.js';
import { ConferencesPage } from './pages/public/ConferencesPage.js';
import { ConferenceDetailPage } from './pages/public/ConferenceDetailPage.js';
import { IssuePage } from './pages/public/IssuePage.js';
import { CurrentIssuePage } from './pages/public/CurrentIssuePage.js';
import { OnlineFirstPage } from './pages/public/OnlineFirstPage.js';
import { SUBMISSION_PAGE_LIST } from './components/admin/submissions/pages.js';
import { LegacySubmissionsRedirect } from './components/admin/submissions/LegacyRedirect.js';
import { ToastProvider } from './components/ui/Toast.js';

// Public Pages
import { HomePage } from './pages/HomePage.js';
import { SignInChooserPage } from './pages/auth/SignInChooserPage.js';
import { AuthorLoginPage } from './pages/auth/AuthorLoginPage.js';
import { EvaluatorLoginPage } from './pages/auth/EvaluatorLoginPage.js';
import { AdminLoginPage } from './pages/auth/AdminLoginPage.js';
import { RegisterPage } from './pages/auth/RegisterPage.js';
import { VerifyEmailPage } from './pages/auth/VerifyEmailPage.js';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage.js';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage.js';
import { ConfirmEmailChangePage } from './pages/auth/ConfirmEmailChangePage.js';
import { AcceptInvitationPage } from './pages/auth/AcceptInvitationPage.js';
import { UnauthorizedPage } from './pages/UnauthorizedPage.js';
import { ArchivePage } from './pages/public/ArchivePage.js';
import { ArticlePage } from './pages/public/ArticlePage.js';
import { JournalsListPage } from './pages/public/JournalsListPage.js';
import { BecomeEvaluatorPage } from './pages/public/BecomeEvaluatorPage.js';
import { EvaluatorInvitationPage } from './pages/evaluator/EvaluatorInvitationPage.js';
import { EvaluatorCommitteeInvitationPage } from './pages/evaluator/EvaluatorCommitteeInvitationPage.js';

// Author portal
import { AuthorDashboardPage } from './pages/portals/AuthorDashboardPage.js';
import { NewJournalSubmissionPage } from './pages/papers/NewJournalSubmissionPage.js';
import { NewConferenceSubmissionPage } from './pages/papers/NewConferenceSubmissionPage.js';
import { PaperListPage } from './pages/papers/PaperListPage.js';
import { PaperDetailPage } from './pages/papers/PaperDetailPage.js';
import { RevisionSubmissionPage } from './pages/papers/RevisionSubmissionPage.js';
import { RevisionComparePage } from './pages/papers/RevisionComparePage.js';
import { AuthorProfilePage } from './pages/author/AuthorProfilePage.js';

// Evaluator portal
import { EvaluatorDashboardPage } from './pages/portals/EvaluatorDashboardPage.js';
import { EvaluatorAssignmentsPage } from './pages/evaluator/EvaluatorAssignmentsPage.js';
import { EvaluatorReviewPage } from './pages/evaluator/EvaluatorReviewPage.js';
import { EvaluatorHistoryPage } from './pages/evaluator/EvaluatorHistoryPage.js';
import { EvaluatorProfilePage } from './pages/evaluator/EvaluatorProfilePage.js';

// Editorial / admin portal
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage.js';
import { AdminSecurityPage } from './pages/admin/AdminSecurityPage.js';
import { AdminUsersPage } from './pages/admin/AdminUsersPage.js';
import { AdminAnalyticsPage } from './pages/admin/AdminAnalyticsPage.js';
import { AdminPapersPage } from './pages/admin/AdminPapersPage.js';
import { AdminPaperDetailPage } from './pages/admin/AdminPaperDetailPage.js';
import { AdminEvaluatorsPage } from './pages/admin/AdminEvaluatorsPage.js';
import { AdminApplicationsPage } from './pages/admin/AdminApplicationsPage.js';
import { AdminProductionPage } from './pages/admin/AdminProductionPage.js';
import { AdminAuditLogPage } from './pages/admin/AdminAuditLogPage.js';

// Shared
import { NotificationsPage } from './pages/NotificationsPage.js';
import { AccountSecurityPage } from './pages/AccountSecurityPage.js';

const AUTHOR = [UserRole.AUTHOR];
const EVALUATOR = [UserRole.EVALUATOR];
const ADMIN = [UserRole.ADMIN];

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <AppShell>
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
              <Route path="/journals/:journalSlug/archive/:identifier" element={<ArticlePage />} />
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

              {/* Evaluator Portal */}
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
              <Route path="*" element={<HomePage />} />
            </Routes>
          </AppShell>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
};

export default App;
