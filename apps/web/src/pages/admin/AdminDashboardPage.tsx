import React from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  FileSearch,
  Filter,
  RefreshCw,
  Send,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { PaperStatus } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { useAdminOverview } from '../../hooks/useAdmin.js';
import { useApiMutation } from '../../hooks/useApiMutation.js';
import { adminApi } from '../../services/admin.api.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Skeleton,
  StatCard,
} from '../../components/ui/index.js';
import { IntegrationsStatusCard } from '../../components/admin/IntegrationsStatusCard.js';
import { formatDateTime, humanize } from '../../utils/format.js';

type Queue = {
  key: keyof NonNullable<ReturnType<typeof useAdminOverview>['data']>['queues'];
  label: string;
  hint: string;
  status?: PaperStatus;
  icon: React.ReactNode;
  tone: 'amber' | 'indigo' | 'emerald' | 'rose' | 'sky' | 'slate';
};

// An admin must act on these; shown under "Needs you".
const NEEDS_YOU: Queue[] = [
  {
    key: 'awaitingScreening',
    label: 'Desk triage',
    hint: 'Awaiting initial screening',
    status: 'SUBMITTED',
    icon: <Filter className="h-4 w-4" />,
    tone: 'amber',
  },
  {
    key: 'awaitingAssignment',
    label: 'Needs reviewers',
    hint: 'Passed screening, no reviewers yet',
    status: 'AWAITING_REVIEWER_ASSIGNMENT',
    icon: <Users className="h-4 w-4" />,
    tone: 'sky',
  },
  {
    key: 'decisionPending',
    label: 'Decision pending',
    hint: 'Reviews ready for a ruling',
    status: 'DECISION_PENDING',
    icon: <Award className="h-4 w-4" />,
    tone: 'emerald',
  },
  {
    key: 'revisionSubmitted',
    label: 'Revisions received',
    hint: 'Choose re-review or decide',
    status: 'REVISION_SUBMITTED',
    icon: <Send className="h-4 w-4" />,
    tone: 'amber',
  },
  {
    key: 'acceptedAwaitingProduction',
    label: 'Accepted',
    hint: 'Ready for production',
    status: 'ACCEPTED',
    icon: <CheckCircle2 className="h-4 w-4" />,
    tone: 'emerald',
  },
  {
    key: 'paidAwaitingPublication',
    label: 'Fee paid',
    hint: 'Ready to publish',
    status: 'PAID_AWAITING_PUBLICATION',
    icon: <CheckCircle2 className="h-4 w-4" />,
    tone: 'emerald',
  },
  {
    key: 'withdrawalRequests',
    label: 'Withdrawals',
    hint: 'Awaiting confirmation',
    status: 'WITHDRAWAL_REQUESTED',
    icon: <Clock className="h-4 w-4" />,
    tone: 'rose',
  },
];

// Already moving on their own; nothing for an admin to decide right now. Shown under "In progress".
const IN_PROGRESS: Queue[] = [
  {
    key: 'underReview',
    label: 'Under review',
    hint: 'Slot 1 & 2 evaluating',
    status: 'UNDER_REVIEW',
    icon: <FileSearch className="h-4 w-4" />,
    tone: 'indigo',
  },
  {
    key: 'inProduction',
    label: 'In production',
    hint: 'Preparing publication',
    status: 'IN_PRODUCTION',
    icon: <BookOpen className="h-4 w-4" />,
    tone: 'slate',
  },
];

/** A queue opens the workflow page that shows exactly its status, or "All papers" filtered to it. */
const queueLink = (status?: PaperStatus): string => {
  if (!status) return '/admin/papers';
  if (status === 'UNDER_REVIEW') return '/admin/papers/reviewing';
  if (status === 'DECISION_PENDING') return '/admin/papers/review-submitted';
  return `/admin/papers/all?status=${status}`;
};

export const AdminDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const { data, isLoading, isError } = useAdminOverview();
  const sweep = useApiMutation(() => adminApi.runReminders(), {
    invalidate: [['admin', 'overview']],
    success: (r) =>
      `Reminder sweep done: ${r.invitationReminders + r.reviewReminders + r.revisionReminders} reminders, ${r.overdueNotices + r.expiredInvitations} editor alerts.`,
  });

  const total = data ? Object.values(data.statusCounts).reduce((a, b) => a + (b ?? 0), 0) : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        badge={<Badge tone="amber">Editorial / admin portal</Badge>}
        title="Editorial Management Studio"
        subtitle={`Signed in as ${user?.email}`}
        actions={
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            loading={sweep.isPending}
            onClick={() => sweep.mutate()}
          >
            Run reminder sweep
          </Button>
        }
      />

      {isError ? <Alert tone="error">The dashboard metrics could not be loaded.</Alert> : null}

      {[
        { title: 'Needs you', queues: NEEDS_YOU },
        { title: 'In progress', queues: IN_PROGRESS },
      ].map(({ title, queues }) => (
        <section key={title} aria-label={`Editorial queues: ${title}`} className="space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {isLoading || !data
              ? Array.from({ length: queues.length }, (_, i) => (
                  <Skeleton key={i} className="h-28 w-full rounded-xl" />
                ))
              : queues.map((q) => {
                  const value = data.queues[q.key];
                  return (
                    <Link
                      key={q.key}
                      to={queueLink(q.status)}
                      className="rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                    >
                      <StatCard
                        label={q.label}
                        value={value}
                        hint={q.hint}
                        icon={q.icon}
                        tone={value === 0 ? 'slate' : q.tone}
                      />
                    </Link>
                  );
                })}
          </div>
        </section>
      ))}

      {data && total === 0 ? (
        <Card>
          <EmptyState
            icon={<BookOpen className="h-7 w-7" />}
            title="No submissions yet"
            description="When authors submit manuscripts they will appear in the queues above, ready for triage and reviewer assignment."
          />
        </Card>
      ) : null}

      {data ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <Card>
            <CardHeader
              title="Reviewer workload"
              icon={<Users className="h-4 w-4 text-slate-500" />}
            />
            <dl className="grid grid-cols-2 gap-4 p-5 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Active reviewers</dt>
                <dd className="font-serif text-2xl font-bold">{data.reviewers.totalEvaluators}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Reviews in progress</dt>
                <dd className="font-serif text-2xl font-bold">
                  {data.reviewers.activeAssignments}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Pending invitations</dt>
                <dd className="font-serif text-2xl font-bold">
                  {data.reviewers.pendingInvitations}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Overdue reviews</dt>
                <dd
                  className={`font-serif text-2xl font-bold ${data.reviewers.overdueReviews > 0 ? 'text-danger-600' : ''}`}
                >
                  {data.reviewers.overdueReviews}
                </dd>
              </div>
            </dl>
          </Card>

          <Card>
            <CardHeader
              title="Last 30 days"
              icon={<ShieldCheck className="h-4 w-4 text-slate-500" />}
            />
            <dl className="grid grid-cols-3 gap-4 p-5 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Submitted</dt>
                <dd className="font-serif text-2xl font-bold">
                  {data.throughput.submittedLast30Days}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Decisions</dt>
                <dd className="font-serif text-2xl font-bold">
                  {data.throughput.decisionsLast30Days}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Published</dt>
                <dd className="font-serif text-2xl font-bold">
                  {data.throughput.publishedLast30Days}
                </dd>
                {data.throughput.publishedDirectLast30Days > 0 ? (
                  <dd className="text-xs text-slate-600">
                    {data.throughput.publishedDirectLast30Days} without peer review
                  </dd>
                ) : null}
              </div>
            </dl>
          </Card>

          <Card>
            <CardHeader
              title="Editorial performance"
              icon={<Award className="h-4 w-4 text-slate-500" />}
            />
            <dl className="grid grid-cols-2 gap-4 p-5 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Avg. days to first decision</dt>
                <dd className="font-serif text-2xl font-bold">
                  {data.avgDaysToFirstDecision ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Acceptance rate</dt>
                <dd className="font-serif text-2xl font-bold">
                  {data.acceptanceRate === null ? '—' : `${data.acceptanceRate}%`}
                </dd>
              </div>
            </dl>
          </Card>
        </div>
      ) : null}

      {data ? (
        <Card>
          <CardHeader
            title="Recent activity"
            subtitle="Latest entries from the immutable audit trail"
            actions={
              <Link
                to="/admin/audit-logs"
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
              >
                Open audit log
              </Link>
            }
          />
          {data.recentActivity.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.recentActivity.map((e) => (
                <li
                  key={e.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Badge tone="slate">{humanize(e.action)}</Badge>
                    <span className="text-slate-600">
                      {e.entityType} · {e.user?.email ?? e.userRole}
                    </span>
                  </div>
                  <time className="text-slate-500" dateTime={e.timestamp}>
                    {formatDateTime(e.timestamp)}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      <IntegrationsStatusCard />
    </div>
  );
};
