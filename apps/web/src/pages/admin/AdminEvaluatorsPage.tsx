import React, { useState } from 'react';
import { MailPlus, Users } from 'lucide-react';
import {
  useAdminEvaluators,
  useEvaluatorAdminMutations,
  useInvitations,
} from '../../hooks/useAdmin.js';
import { ReviewerPhoto } from '../../components/ReviewerPhoto.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Modal,
  PageHeader,
  Pagination,
  SelectInput,
  TableSkeleton,
  Tabs,
  Td,
  TextArea,
  TextInput,
  Th,
} from '../../components/ui/index.js';
import { formatDate } from '../../utils/format.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const InviteModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { invite } = useEvaluatorAdminMutations();
  const [email, setEmail] = useState('');
  const [discipline, setDiscipline] = useState('');
  const [message, setMessage] = useState('');
  const valid = EMAIL.test(email.trim());
  const reset = () => {
    setEmail('');
    setDiscipline('');
    setMessage('');
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Invite a reviewer"
      description="Reviewer accounts are invitation-only. The recipient receives a secure single-use link (valid for 7 days)."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!valid}
            loading={invite.isPending}
            onClick={() =>
              invite.mutate(
                {
                  email: email.trim(),
                  discipline: discipline.trim() || undefined,
                  message: message.trim() || undefined,
                },
                {
                  onSuccess: () => {
                    reset();
                    onClose();
                  },
                },
              )
            }
          >
            Send invitation
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TextInput
          label="Academic e-mail address"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          error={email && !valid ? 'Enter a valid e-mail address' : null}
        />
        <TextInput
          label="Discipline (optional)"
          value={discipline}
          onChange={(e) => setDiscipline(e.target.value)}
          placeholder="e.g. Computer Science"
          help="Pre-fills the reviewer’s expertise profile."
        />
        <TextArea
          label="Personal message (optional)"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={3}
          maxLength={1000}
          counter
        />
      </div>
    </Modal>
  );
};

export const AdminEvaluatorsPage: React.FC = () => {
  const [tab, setTab] = useState('directory');
  const [keyword, setKeyword] = useState('');
  const [discipline, setDiscipline] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [dirPage, setDirPage] = useState(1);
  const [status, setStatus] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const { revoke } = useEvaluatorAdminMutations();

  const directory = useAdminEvaluators({
    keyword: keyword || undefined,
    discipline: discipline || undefined,
    availableOnly: availableOnly || undefined,
    page: dirPage,
    pageSize: 15,
  });
  const invitations = useInvitations({ status: status || undefined, page: 1, limit: 50 });

  const directoryTab = (
    <Card>
      <div className="grid gap-4 border-b border-slate-100 p-5 md:grid-cols-3">
        <TextInput
          label="Keyword"
          type="search"
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setDirPage(1);
          }}
          placeholder="Name, e-mail, specialisation"
        />
        <TextInput
          label="Discipline"
          value={discipline}
          onChange={(e) => {
            setDiscipline(e.target.value);
            setDirPage(1);
          }}
        />
        <label className="flex items-end gap-2 pb-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={availableOnly}
            onChange={(e) => {
              setAvailableOnly(e.target.checked);
              setDirPage(1);
            }}
          />
          Only reviewers with spare capacity
        </label>
      </div>
      {directory.isLoading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : directory.data && directory.data.items.length > 0 ? (
        <>
          <DataTable caption="Registered reviewers">
            <thead>
              <tr>
                <Th>Reviewer</Th>
                <Th>Expertise</Th>
                <Th>Workload</Th>
                <Th>Completed</Th>
                <Th>Review quality</Th>
                <Th>Availability</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {directory.data.items.map((e) => (
                <tr key={e.userId}>
                  <Td>
                    <div className="flex items-center gap-3">
                      <ReviewerPhoto
                        src={e.hasPhoto ? `/admin/evaluators/${e.userId}/photo` : null}
                        alt={`Photo of ${e.name}`}
                      />
                      <div>
                        <p className="font-semibold">{e.name}</p>
                        <p className="text-xs text-slate-500">
                          {e.email}
                          {e.affiliation ? ` · ${e.affiliation}` : ''}
                        </p>
                      </div>
                    </div>
                  </Td>
                  <Td>
                    <p className="text-xs font-medium">{e.discipline}</p>
                    <p className="text-xs text-slate-500">{e.specializations.join(', ') || '—'}</p>
                  </Td>
                  <Td>
                    <Badge tone={e.activeReviewCount >= e.maxActiveReviews ? 'rose' : 'slate'}>
                      {e.activeReviewCount}/{e.maxActiveReviews} active
                    </Badge>
                  </Td>
                  <Td className="text-xs">{e.completedReviewCount}</Td>
                  <Td className="text-xs">
                    {e.qualityAverage === null ? (
                      <span className="text-slate-500">Not rated</span>
                    ) : (
                      <>
                        <span className="font-semibold">{e.qualityAverage.toFixed(1)}</span> / 5
                        <span className="text-slate-500"> ({e.qualityRatingCount})</span>
                      </>
                    )}
                  </Td>
                  <Td>
                    <Badge tone={e.isAvailable ? 'emerald' : 'amber'}>
                      {e.isAvailable ? 'Available' : 'Unavailable'}
                    </Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <Pagination
            page={directory.data.meta.page}
            totalPages={directory.data.meta.totalPages}
            totalCount={directory.data.meta.totalCount}
            onPageChange={setDirPage}
          />
        </>
      ) : (
        <EmptyState
          icon={<Users className="h-7 w-7" />}
          title="No reviewers found"
          description="Invite reviewers by e-mail; once they accept they appear here and can be assigned to manuscripts."
          action={
            <Button onClick={() => setInviteOpen(true)} icon={<MailPlus className="h-4 w-4" />}>
              Invite a reviewer
            </Button>
          }
        />
      )}
    </Card>
  );

  const invitationsTab = (
    <Card>
      <div className="border-b border-slate-100 p-5">
        <SelectInput
          label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          containerClassName="max-w-xs"
        >
          <option value="">All</option>
          <option value="pending">Pending</option>
          <option value="accepted">Accepted</option>
          <option value="expired">Expired / revoked</option>
        </SelectInput>
      </div>
      {invitations.isError ? (
        <div className="p-5">
          <Alert tone="error">Invitations could not be loaded.</Alert>
        </div>
      ) : null}
      {invitations.isLoading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : invitations.data && invitations.data.invitations.length > 0 ? (
        <DataTable caption="Reviewer account invitations">
          <thead>
            <tr>
              <Th>E-mail</Th>
              <Th>Discipline</Th>
              <Th>Status</Th>
              <Th>Sent</Th>
              <Th>Expires</Th>
              <Th>
                <span className="sr-only">Actions</span>
              </Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invitations.data.invitations.map((i) => {
              const pending = !i.isAccepted && !i.isExpired;
              return (
                <tr key={i.id}>
                  <Td className="font-medium">{i.email}</Td>
                  <Td className="text-xs">{i.discipline ?? '—'}</Td>
                  <Td>
                    <Badge tone={i.isAccepted ? 'emerald' : i.isExpired ? 'slate' : 'amber'}>
                      {i.isAccepted ? 'Accepted' : i.isExpired ? 'Expired / revoked' : 'Pending'}
                    </Badge>
                  </Td>
                  <Td className="text-xs">{formatDate(i.createdAt)}</Td>
                  <Td className="text-xs">{formatDate(i.expiresAt)}</Td>
                  <Td className="text-right">
                    {pending ? (
                      <Button size="sm" variant="ghost" onClick={() => setRevoking(i.id)}>
                        Revoke
                      </Button>
                    ) : null}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      ) : (
        <EmptyState
          title="No invitations"
          description="Invite reviewers to build your reviewer pool."
        />
      )}
    </Card>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reviewers"
        subtitle="Invite reviewers, monitor their workload and expertise."
        actions={
          <Button onClick={() => setInviteOpen(true)} icon={<MailPlus className="h-4 w-4" />}>
            Invite reviewer
          </Button>
        }
      />
      <Tabs
        label="Reviewer sections"
        activeId={tab}
        onChange={setTab}
        tabs={[
          { id: 'directory', label: 'Directory', content: directoryTab },
          { id: 'invitations', label: 'Account invitations', content: invitationsTab },
        ]}
      />
      <InviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} />
      <ConfirmDialog
        open={revoking !== null}
        title="Revoke invitation?"
        tone="danger"
        confirmLabel="Revoke"
        loading={revoke.isPending}
        message="The invitation link stops working immediately. You can send a new invitation at any time."
        onCancel={() => setRevoking(null)}
        onConfirm={() =>
          revoking && revoke.mutate(revoking, { onSuccess: () => setRevoking(null) })
        }
      />
    </div>
  );
};
