import React from 'react';
import { Link } from 'react-router-dom';
import { Award, BookOpen, CheckSquare, Clock, ShieldCheck, TriangleAlert } from 'lucide-react';
import { ReviewerPhoto } from '../../components/ReviewerPhoto.js';
import { useAuth } from '../../context/AuthContext.js';
import { useEvaluatorDashboard, useEvaluatorProfile } from '../../hooks/useEvaluator.js';
import {
  Alert,
  Badge,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Skeleton,
  StatCard,
} from '../../components/ui/index.js';
import { ASSIGNMENT_STATUS_TONE } from '../../utils/labels.js';
import { deadlineLabel, formatDate, humanize } from '../../utils/format.js';

export const EvaluatorDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const { data, isLoading, isError } = useEvaluatorDashboard();
  const profile = useEvaluatorProfile();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <ReviewerPhoto
          src={profile.data?.hasPhoto ? `/evaluator/profile/photo?u=${user?.id}` : null}
          alt="Your profile photo"
          className="h-16 w-16"
        />
        <div className="min-w-0 flex-1">
          <PageHeader
            badge={<Badge tone="emerald">Reviewer portal</Badge>}
            title={`Welcome, ${[user?.salutation, user?.firstName, user?.lastName].filter(Boolean).join(' ')}`}
            subtitle={`${user?.affiliation ?? 'Academic institution'} · double-blind covenant active`}
            actions={
              <span className="inline-flex items-center gap-2 rounded-lg border border-success-200 bg-success-50 px-3 py-1.5 text-xs font-medium text-success-800">
                <ShieldCheck className="h-4 w-4 text-success-600" aria-hidden="true" /> Your
                identity is never disclosed to authors
              </span>
            }
          />
        </div>
      </div>

      {profile.data && !profile.data.hasPhoto ? (
        <Alert tone="info">
          <Link to="/evaluator/profile" className="font-semibold underline">
            Add a profile photo
          </Link>{' '}
          to complete your reviewer profile. Authors never see it.
        </Alert>
      ) : null}

      {isError ? <Alert tone="error">Your dashboard could not be loaded.</Alert> : null}

      <section
        aria-label="Review summary"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {isLoading || !data ? (
          Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl" />
          ))
        ) : (
          <>
            <Link
              to="/evaluator/assignments"
              className="rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <StatCard
                label="Pending invitations"
                value={data.pendingInvitations}
                hint="Awaiting your response"
                icon={<Clock className="h-4 w-4" />}
                tone="amber"
              />
            </Link>
            <Link
              to="/evaluator/assignments"
              className="rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <StatCard
                label="Active reviews"
                value={data.activeReviews}
                hint="Assignments in progress"
                icon={<BookOpen className="h-4 w-4" />}
                tone="emerald"
              />
            </Link>
            <StatCard
              label="Completed reviews"
              value={data.completedReviews}
              hint="Submitted evaluation reports"
              icon={<CheckSquare className="h-4 w-4" />}
              tone="indigo"
            />
            <StatCard
              label="Overdue"
              value={data.overdueReviews}
              hint="Past their deadline"
              icon={<TriangleAlert className="h-4 w-4" />}
              tone={data.overdueReviews > 0 ? 'rose' : 'slate'}
            />
          </>
        )}
      </section>

      <Card>
        <CardHeader title="Next deadlines" />
        {data && data.upcoming.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {data.upcoming.map((i) => {
              const d = deadlineLabel(i.deadlineAt);
              return (
                <li key={i.assignmentId}>
                  <Link
                    to={`/evaluator/assignments/${i.assignmentId}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {i.paperTitle}
                      </p>
                      <p className="text-xs text-slate-500">
                        {i.paperCode} · {i.subjectCategory}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={ASSIGNMENT_STATUS_TONE[i.assignmentStatus]}>
                        {humanize(i.assignmentStatus)}
                      </Badge>
                      <span
                        className={`text-xs ${d.overdue ? 'font-semibold text-danger-600' : d.soon ? 'text-amber-700' : 'text-slate-500'}`}
                      >
                        {formatDate(i.deadlineAt)} · {d.text}
                      </span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            icon={<Award className="h-7 w-7" />}
            title="No active review assignments"
            description="When the editors invite you to evaluate a manuscript matching your discipline, the invitation appears here and in your inbox."
          />
        )}
      </Card>
    </div>
  );
};
