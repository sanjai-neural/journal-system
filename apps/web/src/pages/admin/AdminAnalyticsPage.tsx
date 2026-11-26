import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';
import type { AnalyticsDashboardDTO, DurationStatDTO } from '@journal/shared-types';
import { useAnalyticsDashboard } from '../../hooks/useAdmin.js';
import {
  ChartCard,
  ColumnChart,
  HBarChart,
  type ChartDatum,
} from '../../components/charts/Charts.js';
import {
  Alert,
  Card,
  EmptyState,
  PageHeader,
  SelectInput,
  Skeleton,
  StatCard,
  TextInput,
} from '../../components/ui/index.js';

const days = (n: number | null): string => (n === null ? '—' : `${n} d`);
const pct = (n: number | null): string => (n === null ? '—' : `${n}%`);
const cases = (n: number): string => `${n} ${n === 1 ? 'case' : 'cases'}`;

/** "Based on N cases", with a plain warning when N is too small to lean on. */
const basis = (n: number): string =>
  n === 0
    ? 'No cases in this range'
    : n < 5
      ? `Only ${cases(n)}: treat as indicative`
      : `Based on ${cases(n)}`;

const statDetail = (label: string, s: DurationStatDTO): string =>
  s.n === 0
    ? `${label}\nNo data yet`
    : `${label}\nMedian ${days(s.medianDays)} · mean ${days(s.meanDays)} · 90th percentile ${days(s.p90Days)}\n${basis(s.n)}`;

/** Management analytics. Real data only: a figure with nothing behind it is shown as "—" with the reason, never as 0. */
export const AdminAnalyticsPage: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const granularity = params.get('granularity') ?? '';
  const { data, isLoading, isError } = useAnalyticsDashboard({
    from: from || undefined,
    to: to || undefined,
    granularity: granularity || undefined,
  });

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics"
        subtitle="Computed live from the journal's records. Counts and durations only: nothing here names an author or a reviewer."
      />

      <Card>
        <div className="grid gap-4 p-5 sm:grid-cols-3">
          <TextInput
            label="From"
            type="date"
            value={from || data?.range.from || ''}
            onChange={(e) => set('from', e.target.value)}
          />
          <TextInput
            label="To"
            type="date"
            value={to || data?.range.to || ''}
            onChange={(e) => set('to', e.target.value)}
          />
          <SelectInput
            label="Group submissions by"
            value={granularity}
            onChange={(e) => set('granularity', e.target.value)}
          >
            <option value="">Automatic</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
          </SelectInput>
        </div>
      </Card>

      {isError ? (
        <Alert tone="error">
          The analytics could not be loaded. Check the date range and try again.
        </Alert>
      ) : null}
      {isLoading || !data ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      ) : (
        <Dashboard d={data} />
      )}
    </div>
  );
};

const reviewerFootnote = (d: AnalyticsDashboardDTO): string =>
  d.reviewers.onTime.rate === null
    ? 'No reviews were submitted in this range, so there is no on-time rate.'
    : `${pct(d.reviewers.onTime.rate)} of ${cases(d.reviewers.onTime.n)} arrived by their deadline. ${basis(d.reviewers.onTime.n)}.`;

const Dashboard: React.FC<{ d: AnalyticsDashboardDTO }> = ({ d }) => {
  const stage = (key: string) => d.turnaround.find((s) => s.key === key)!;
  const firstDecision = stage('END_TO_END');
  const o = d.outcomes;

  const outcomeData: ChartDatum[] = [
    { label: 'Accepted', value: o.accepted, display: String(o.accepted) },
    { label: 'In revision', value: o.inRevision, display: String(o.inRevision) },
    { label: 'In progress', value: o.inProgress, display: String(o.inProgress) },
    { label: 'Rejected after review', value: o.rejected, display: String(o.rejected) },
    { label: 'Desk-rejected', value: o.deskRejected, display: String(o.deskRejected) },
    { label: 'Withdrawn', value: o.withdrawn, display: String(o.withdrawn) },
  ].sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

  const decisionData: ChartDatum[] = [
    { label: 'Accept', value: d.decisions.ACCEPT, display: String(d.decisions.ACCEPT) },
    {
      label: 'Minor revision',
      value: d.decisions.MINOR_REVISION,
      display: String(d.decisions.MINOR_REVISION),
    },
    {
      label: 'Major revision',
      value: d.decisions.MAJOR_REVISION,
      display: String(d.decisions.MAJOR_REVISION),
    },
    { label: 'Reject', value: d.decisions.REJECT, display: String(d.decisions.REJECT) },
  ];

  const stageData: ChartDatum[] = d.turnaround.map((s) => ({
    label: s.label,
    value: s.medianDays,
    display: s.n === 0 ? 'No data yet' : `${days(s.medianDays)} · ${cases(s.n)}`,
    detail: statDetail(s.label, s),
  }));

  return (
    <>
      <section aria-label="Headline figures" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Acceptance rate"
          value={pct(o.acceptanceRate)}
          hint={
            o.decided === 0
              ? 'No papers decided yet in this range'
              : `${o.accepted} accepted of ${o.decided} decided (desk rejections included)`
          }
        />
        <StatCard
          label="Median time to first decision"
          value={firstDecision.n === 0 ? '—' : `${firstDecision.medianDays} days`}
          hint={basis(firstDecision.n)}
        />
        <StatCard
          label="Overdue reviews"
          value={d.overdue.total}
          hint={`${d.overdue.unansweredInvitations} invitation${d.overdue.unansweredInvitations === 1 ? '' : 's'} unanswered for over a week · today`}
        />
        <StatCard
          label="Reviewer utilisation"
          value={pct(d.load.utilisation)}
          hint={
            d.load.utilisation === null
              ? 'No reviewer capacity right now'
              : `${d.load.openAssignments} open reviews · ${d.load.available} reviewers available · today`
          }
        />
      </section>

      <section aria-label="Publications by review path">
        <Card>
          <dl className="grid gap-4 p-5 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-slate-600">Published after peer review</dt>
              <dd className="font-serif text-2xl font-bold">{d.publications.peerReviewed}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-600">Published directly (editorial)</dt>
              <dd className="font-serif text-2xl font-bold">{d.publications.editorialDirect}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-600">Submitted, then accepted without review</dt>
              <dd className="font-serif text-2xl font-bold">{o.editorialDirect}</dd>
            </div>
          </dl>
          <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-600">
            Direct publications are left out of acceptance rates, decision counts, review turnaround
            and reviewer figures.
          </p>
        </Card>
      </section>

      {!d.hasData ? (
        <Card>
          <EmptyState
            icon={<BarChart3 className="h-7 w-7" />}
            title="Nothing happened in this period"
            description={`No submissions, decisions or reviews between ${d.range.from} and ${d.range.to}. Choose a wider range to see history. The reviewer figures below are today's snapshot.`}
          />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <ChartCard
            title="Submissions over time"
            subtitle={`Papers submitted per ${d.range.granularity}`}
            table={{
              caption: 'Submissions per period',
              columns: ['Period', 'Submissions'],
              rows: d.submissionsOverTime.map((p) => [p.label, p.count]),
            }}
          >
            <ColumnChart
              label={`Submissions per ${d.range.granularity}`}
              unit="submissions"
              data={d.submissionsOverTime.map((p) => ({
                label: p.label,
                value: p.count,
                short:
                  d.range.granularity === 'month'
                    ? p.label.slice(0, 3)
                    : p.label.replace('Week of ', '').slice(0, 6),
              }))}
            />
          </ChartCard>

          <ChartCard
            title="Where submitted papers stand"
            subtitle={`${o.submitted} paper${o.submitted === 1 ? '' : 's'} submitted in this range`}
            table={{
              caption: 'Outcomes of papers submitted in the range',
              columns: ['Outcome', 'Papers'],
              rows: [
                ...outcomeData.map((x) => [x.label, x.value ?? 0] as [string, number]),
                ['Acceptance rate', pct(o.acceptanceRate)],
                ['Rejection rate (incl. desk)', pct(o.rejectionRate)],
              ],
            }}
            footnote={
              o.decided === 0
                ? 'No paper in this range has a settled outcome yet, so no rates are shown.'
                : `Acceptance ${pct(o.acceptanceRate)} · rejection incl. desk rejection ${pct(o.rejectionRate)}, of ${o.decided} decided.`
            }
          >
            <HBarChart label="Papers by outcome" data={outcomeData} />
          </ChartCard>

          <ChartCard
            title="Time in each stage"
            subtitle="Median days; a stage counts in the period it ended"
            table={{
              caption: 'Turnaround per stage in days',
              columns: ['Stage', 'Cases', 'Median', 'Mean', '90th percentile'],
              rows: d.turnaround.map((s) => [
                s.label,
                s.n,
                days(s.medianDays),
                days(s.meanDays),
                days(s.p90Days),
              ]),
            }}
            footnote="Each stage runs between two recorded moments. Hover a bar, or view the table, for the mean and 90th percentile."
          >
            <HBarChart label="Median days per stage" data={stageData} />
          </ChartCard>

          <ChartCard
            title="Editorial decisions"
            subtitle="Decisions rendered in this range"
            table={{
              caption: 'Decisions by type',
              columns: ['Decision', 'Count'],
              rows: decisionData.map((x) => [x.label, x.value ?? 0]),
            }}
            footnote={
              d.decisions.total === 0
                ? 'No decisions were rendered in this range.'
                : `${d.decisions.total} decision${d.decisions.total === 1 ? '' : 's'} in total.`
            }
          >
            <HBarChart label="Decisions by type" data={decisionData} />
          </ChartCard>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title="Reviewer performance"
          subtitle="Median days, for reviews and invitations in this range"
          table={{
            caption: 'Reviewer performance',
            columns: ['Measure', 'Cases', 'Median', 'Mean', '90th percentile'],
            rows: [
              [
                'Invitation to review submitted',
                d.reviewers.turnaround.n,
                days(d.reviewers.turnaround.medianDays),
                days(d.reviewers.turnaround.meanDays),
                days(d.reviewers.turnaround.p90Days),
              ],
              [
                'Invitation to response',
                d.reviewers.responseTime.n,
                days(d.reviewers.responseTime.medianDays),
                days(d.reviewers.responseTime.meanDays),
                days(d.reviewers.responseTime.p90Days),
              ],
              ['Reviews on time', d.reviewers.onTime.n, pct(d.reviewers.onTime.rate), '—', '—'],
            ],
          }}
          footnote={reviewerFootnote(d)}
        >
          <HBarChart
            label="Reviewer durations in days"
            data={[
              {
                label: 'Days to submit a review',
                value: d.reviewers.turnaround.medianDays,
                display:
                  d.reviewers.turnaround.n === 0
                    ? 'No data yet'
                    : `${days(d.reviewers.turnaround.medianDays)} · ${cases(d.reviewers.turnaround.n)}`,
                detail: statDetail('Invitation to review submitted', d.reviewers.turnaround),
              },
              {
                label: 'Days to respond',
                value: d.reviewers.responseTime.medianDays,
                display:
                  d.reviewers.responseTime.n === 0
                    ? 'No data yet'
                    : `${days(d.reviewers.responseTime.medianDays)} · ${cases(d.reviewers.responseTime.n)}`,
                detail: statDetail('Invitation to response', d.reviewers.responseTime),
              },
            ]}
          />
        </ChartCard>

        <ChartCard
          title="Reviewer load today"
          subtitle={`${d.load.evaluators} active reviewer${d.load.evaluators === 1 ? '' : 's'} · ${d.load.available} available · ${d.load.atCapacity} at capacity · ${d.load.unavailable} unavailable`}
          table={{
            caption: 'Reviewers by number of open reviews',
            columns: ['Open reviews', 'Reviewers'],
            rows: d.load.byOpenCount.map((b) => [b.label, b.evaluators]),
          }}
          footnote={
            d.load.evaluators === 0
              ? 'No reviewers have accepted an invitation yet.'
              : `Utilisation ${pct(d.load.utilisation)} of the available reviewers' capacity.`
          }
        >
          <HBarChart
            label="Reviewers by open reviews"
            data={d.load.byOpenCount.map((b) => ({
              label: b.label,
              value: b.evaluators,
              display: String(b.evaluators),
            }))}
          />
        </ChartCard>

        <ChartCard
          title="Overdue reviews"
          subtitle="Accepted reviews past their deadline, by how late · today"
          table={{
            caption: 'Overdue reviews by lateness',
            columns: ['How late', 'Reviews'],
            rows: [
              ...d.overdue.byAge.map((b) => [b.label, b.count] as [string, number]),
              ['Invitations unanswered for over 7 days', d.overdue.unansweredInvitations],
            ],
          }}
          footnote={`${d.overdue.unansweredInvitations} invitation${d.overdue.unansweredInvitations === 1 ? '' : 's'} have gone unanswered for over a week.`}
        >
          <HBarChart
            label="Overdue reviews by lateness"
            data={d.overdue.byAge.map((b) => ({
              label: b.label,
              value: b.count,
              display: String(b.count),
            }))}
          />
        </ChartCard>
      </div>
    </>
  );
};
