import React, { useState } from 'react';
import { Bell, MailPlus, Users, UserMinus, UserPlus } from 'lucide-react';
import type { AdminPaperDetailDTO, ReviewRoundDTO } from '@journal/shared-types';
import { useReviewPanel, type useAdminPaperMutations } from '../../hooks/useAdmin.js';
import { Badge, Button, Card, CardHeader, DataTable, EmptyState, Td, Th } from '../ui/index.js';
import { ASSIGNMENT_STATUS_TONE } from '../../utils/labels.js';
import { deadlineLabel, formatDate, humanize } from '../../utils/format.js';

type Mutations = ReturnType<typeof useAdminPaperMutations>;
const ACTIVE = ['INVITED', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED'];

interface Props {
  paper: AdminPaperDetailDTO;
  mutations: Mutations;
  onAssign: () => void;
  onReplace: (slot: number) => void;
  onCancel: (assignmentId: string, evaluatorName: string) => void;
  onContinuePanel: () => void;
}

/** Vacant slot numbers of an open round (declined / cancelled with no active successor). */
export function vacantSlots(round: ReviewRoundDTO): number[] {
  if (round.status === 'COMPLETED' || round.status === 'CANCELLED') return [];
  if (round.assignments.length === 0) return [];
  const active = new Set(
    round.assignments.filter((a) => ACTIVE.includes(a.status)).map((a) => a.slotNumber),
  );
  return [1, 2].filter((slot) => !active.has(slot));
}

export const ReviewersTab: React.FC<Props> = ({
  paper,
  mutations,
  onAssign,
  onReplace,
  onCancel,
  onContinuePanel,
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const rounds = [...paper.rounds].sort((a, b) => b.roundNumber - a.roundNumber);
  const canAssign = paper.availableActions.includes('ASSIGN_EVALUATORS');
  const canContinuePanel = paper.availableActions.includes('CONTINUE_WITH_PANEL');
  const panel = useReviewPanel(paper.id, paper.submissionTarget === 'JOURNAL' && rounds.length > 0);
  const panelMembers = [...(panel.data?.members ?? [])].sort((a, b) => a.slotNumber - b.slotNumber);

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await action();
    } finally {
      setBusy(null);
    }
  };

  if (rounds.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<UserPlus className="h-7 w-7" />}
          title="No review rounds yet"
          description="Once a manuscript has passed desk screening you can invite exactly two evaluators (Slot 1 and Slot 2)."
          action={
            canAssign ? (
              <Button onClick={onAssign} icon={<UserPlus className="h-4 w-4" />}>
                Assign evaluators
              </Button>
            ) : undefined
          }
        />
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {panelMembers.length > 0 ? (
        <Card>
          <CardHeader title="Review panel" icon={<Users className="h-4 w-4" />} />
          <ul
            aria-label="Current review panel"
            className="divide-y divide-slate-100 px-5 py-3 text-sm"
          >
            {panelMembers.map((m) => (
              <li key={m.slotNumber} className="flex items-center justify-between py-1.5">
                <span>
                  <span className="mr-2 font-mono text-xs font-bold text-slate-500">
                    Slot {m.slotNumber}
                  </span>
                  {m.evaluatorName}
                </span>
                <span className="text-[11px] text-slate-500">
                  on the panel since round {m.establishedInRound}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {canAssign || canContinuePanel ? (
        <div className="flex justify-end">
          {canContinuePanel ? (
            <Button onClick={onContinuePanel} icon={<UserPlus className="h-4 w-4" />}>
              Continue with the same panel
            </Button>
          ) : (
            <Button onClick={onAssign} icon={<UserPlus className="h-4 w-4" />}>
              Assign evaluators for the next round
            </Button>
          )}
        </div>
      ) : null}

      {rounds.map((round) => {
        const vacant = vacantSlots(round);
        return (
          <Card key={round.id}>
            <CardHeader
              title={`Round ${round.roundNumber} · manuscript v${round.versionNumber}`}
              subtitle={`Target deadline ${formatDate(round.targetDeadline)}`}
              actions={
                <div className="flex items-center gap-2">
                  {round.isEditorOnly ? <Badge tone="sky">Editor-only</Badge> : null}
                  {round.openedViaContinuity ? (
                    <Badge tone="indigo">
                      <Users aria-hidden="true" className="mr-1 h-3 w-3" />
                      Continued panel
                    </Badge>
                  ) : null}
                  <Badge
                    tone={
                      round.status === 'COMPLETED'
                        ? 'emerald'
                        : round.status === 'IN_PROGRESS'
                          ? 'indigo'
                          : 'amber'
                    }
                  >
                    {humanize(round.status)}
                  </Badge>
                </div>
              }
            />
            {round.assignments.length === 0 ? (
              <p className="px-5 py-6 text-sm text-slate-500">
                No external evaluators: the editor decides directly on this version.
              </p>
            ) : (
              <DataTable caption={`Assignments for review round ${round.roundNumber}`}>
                <thead>
                  <tr>
                    <Th>Slot</Th>
                    <Th>Evaluator</Th>
                    <Th>Status</Th>
                    <Th>Timeline</Th>
                    <Th>Deadline</Th>
                    <Th>
                      <span className="sr-only">Actions</span>
                    </Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {round.assignments.map((a) => {
                    const open = ['INVITED', 'ACCEPTED', 'IN_PROGRESS'].includes(a.status);
                    const deadline = deadlineLabel(a.deadlineAt);
                    return (
                      <tr
                        key={a.id}
                        className={ACTIVE.includes(a.status) ? '' : 'bg-slate-50/60 text-slate-500'}
                      >
                        <Td className="font-mono text-xs font-bold">#{a.slotNumber}</Td>
                        <Td>
                          <p className="text-sm font-semibold">{a.evaluator.name}</p>
                          <p className="text-[11px] text-slate-500">
                            {a.evaluator.email}
                            {a.evaluator.affiliation ? ` · ${a.evaluator.affiliation}` : ''}
                          </p>
                        </Td>
                        <Td>
                          <Badge tone={ASSIGNMENT_STATUS_TONE[a.status]}>
                            {humanize(a.status)}
                          </Badge>
                          {a.hasSubmittedReview ? (
                            <p className="mt-1 text-[10px] font-semibold text-emerald-700">
                              Review locked
                            </p>
                          ) : null}
                          {a.declineReason ? (
                            <p className="mt-1 max-w-[220px] text-[11px] italic text-slate-500">
                              “{a.declineReason}”
                            </p>
                          ) : null}
                        </Td>
                        <Td className="text-[11px] text-slate-500">
                          Invited {formatDate(a.invitedAt)}
                          {a.respondedAt ? (
                            <>
                              <br />
                              Responded {formatDate(a.respondedAt)}
                            </>
                          ) : null}
                        </Td>
                        <Td className="whitespace-nowrap text-xs">
                          {formatDate(a.deadlineAt)}
                          {open ? (
                            <span
                              className={`block text-[11px] ${deadline.overdue ? 'font-semibold text-rose-600' : deadline.soon ? 'text-amber-700' : 'text-slate-500'}`}
                            >
                              {deadline.text}
                            </span>
                          ) : null}
                        </Td>
                        <Td>
                          {open ? (
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {a.status === 'INVITED' ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  icon={<MailPlus className="h-3.5 w-3.5" />}
                                  loading={busy === `resend-${a.id}`}
                                  onClick={() =>
                                    run(`resend-${a.id}`, () =>
                                      mutations.resendInvitation.mutateAsync(a.id),
                                    )
                                  }
                                >
                                  Re-send
                                </Button>
                              ) : null}
                              <Button
                                size="sm"
                                variant="secondary"
                                icon={<Bell className="h-3.5 w-3.5" />}
                                loading={busy === `remind-${a.id}`}
                                onClick={() =>
                                  run(`remind-${a.id}`, () => mutations.remind.mutateAsync(a.id))
                                }
                              >
                                Remind
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={<UserMinus className="h-3.5 w-3.5" />}
                                onClick={() => onCancel(a.id, a.evaluator.name)}
                              >
                                Cancel
                              </Button>
                            </div>
                          ) : null}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            )}
            {vacant.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">
                <span>
                  Slot {vacant.join(' and ')} {vacant.length > 1 ? 'are' : 'is'} vacant — the review
                  cannot proceed until {vacant.length > 1 ? 'replacements are' : 'a replacement is'}{' '}
                  assigned.
                </span>
                <div className="flex gap-2">
                  {vacant.map((slot) => (
                    <Button
                      key={slot}
                      size="sm"
                      onClick={() => onReplace(slot)}
                      icon={<UserPlus className="h-3.5 w-3.5" />}
                    >
                      Replace Slot {slot}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
          </Card>
        );
      })}
    </div>
  );
};
