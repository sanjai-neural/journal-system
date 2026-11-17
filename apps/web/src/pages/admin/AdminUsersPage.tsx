import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, UserCog } from 'lucide-react';
import type { AdminUserListItemDTO } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { useAdminUsers } from '../../hooks/useAdmin.js';
import { adminApi } from '../../services/admin.api.js';
import { VacatedSlotsModal } from '../../components/admin/VacatedSlotsModal.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Modal,
  PageHeader,
  Pagination,
  SelectInput,
  TableSkeleton,
  Td,
  TextArea,
  TextInput,
  Th,
} from '../../components/ui/index.js';
import { toErrorMessage } from '../../utils/errors.js';
import { formatDate } from '../../utils/format.js';

type Action =
  | { kind: 'deactivate'; user: AdminUserListItemDTO }
  | { kind: 'reactivate'; user: AdminUserListItemDTO }
  | { kind: 'reset2fa'; user: AdminUserListItemDTO };

const ROLE_LABEL = { AUTHOR: 'Author', EVALUATOR: 'Evaluator', ADMIN: 'Administrator' } as const;
const TWO_FACTOR_LABEL = {
  ACTIVE: ['emerald', 'On'],
  PENDING_CONFIRMATION: ['amber', 'Setting up'],
  AWAITING_ENROLMENT: ['amber', 'Not set up'],
} as const;

const COPY: Record<
  Action['kind'],
  { title: string; verb: string; help: string; tone: 'danger' | 'primary' }
> = {
  deactivate: {
    title: 'Deactivate account',
    verb: 'Deactivate',
    help: 'They are signed out everywhere at once and cannot sign in until you reactivate the account.',
    tone: 'danger',
  },
  reactivate: {
    title: 'Reactivate account',
    verb: 'Reactivate',
    help: 'They can sign in again with their existing password.',
    tone: 'primary',
  },
  reset2fa: {
    title: 'Reset two-factor setup',
    verb: 'Reset two-factor setup',
    help: 'Their authenticator and recovery codes stop working and they are signed out. You will get a one-time enrolment code to give them in person or by a trusted channel.',
    tone: 'danger',
  },
};

/** User management: find accounts, deactivate or reactivate them (with a recorded reason), reset an administrator's 2FA. */
export const AdminUsersPage: React.FC = () => {
  const { user: me } = useAuth();
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  const [slotsFor, setSlotsFor] = useState<{ id: string; name: string } | null>(null);
  const [issuedCode, setIssuedCode] = useState<{ email: string; code: string } | null>(null);
  const users = useAdminUsers({
    q: q || undefined,
    role: role || undefined,
    status,
    page,
    pageSize: 15,
  });

  const run = useMutation({
    mutationFn: async (a: Action) => {
      if (a.kind === 'deactivate') return adminApi.deactivateUser(a.user.id, reason);
      if (a.kind === 'reactivate') return adminApi.reactivateUser(a.user.id, reason);
      const result = await adminApi.resetTwoFactor(a.user.id, reason);
      setIssuedCode({ email: a.user.email, code: result.enrolmentCode });
      return result;
    },
    onSuccess: (data, a) => {
      // deactivating an evaluator cancels their open assignments: go straight to the slots that now need someone
      if ('vacatedSlots' in data && data.vacatedSlots.length > 0)
        setSlotsFor({ id: a.user.id, name: a.user.name });
      setAction(null);
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
  });

  const close = () => {
    setAction(null);
    setReason('');
    run.reset();
  };
  const reasonValid = reason.trim().length >= 10;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        subtitle="Every account on the platform. Roles are fixed; administrators exist only through the server."
      />

      {issuedCode ? (
        <Alert tone="success" title={`New enrolment code for ${issuedCode.email}`}>
          <p>
            Shown only now. They need it, with their password, at their next sign-in:{' '}
            <span className="select-all font-mono text-sm font-semibold">{issuedCode.code}</span>
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              icon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void navigator.clipboard?.writeText(issuedCode.code)}
            >
              Copy code
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setIssuedCode(null)}>
              Done, I have passed it on
            </Button>
          </div>
        </Alert>
      ) : null}

      <Card>
        <div className="grid gap-4 border-b border-slate-100 p-5 md:grid-cols-3">
          <TextInput
            label="Search"
            type="search"
            value={q}
            placeholder="Name or e-mail"
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          <SelectInput
            label="Role"
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All roles</option>
            <option value="AUTHOR">Authors</option>
            <option value="EVALUATOR">Evaluators</option>
            <option value="ADMIN">Administrators</option>
          </SelectInput>
          <SelectInput
            label="Status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">All accounts</option>
            <option value="active">Active</option>
            <option value="inactive">Deactivated</option>
          </SelectInput>
        </div>

        {users.isError ? (
          <div className="p-5">
            <Alert tone="error">The user list could not be loaded.</Alert>
          </div>
        ) : users.isLoading || !users.data ? (
          <TableSkeleton rows={6} cols={5} />
        ) : users.data.items.length === 0 ? (
          <EmptyState
            icon={<UserCog className="h-7 w-7" />}
            title="No accounts match"
            description="Try a different search or filter."
          />
        ) : (
          <>
            <DataTable caption="Accounts">
              <thead>
                <tr>
                  <Th>Account</Th>
                  <Th>Role</Th>
                  <Th>Status</Th>
                  <Th>Two-factor</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.data.items.map((u) => {
                  const isMe = u.id === me?.id;
                  const [tone, label] = u.twoFactor
                    ? TWO_FACTOR_LABEL[u.twoFactor]
                    : (['slate', '—'] as const);
                  return (
                    <tr key={u.id}>
                      <Td>
                        <p className="font-semibold text-slate-900">
                          {u.name}
                          {isMe ? (
                            <span className="ml-2 text-[11px] font-medium text-slate-600">
                              (you)
                            </span>
                          ) : null}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {u.email} · joined {formatDate(u.createdAt)}
                        </p>
                      </Td>
                      <Td>{ROLE_LABEL[u.role]}</Td>
                      <Td>
                        <Badge tone={u.isActive ? 'emerald' : 'rose'}>
                          {u.isActive ? 'Active' : 'Deactivated'}
                        </Badge>
                      </Td>
                      <Td>
                        <Badge tone={tone}>{label}</Badge>
                      </Td>
                      <Td>
                        <div className="flex flex-wrap justify-end gap-2">
                          {u.isActive ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={isMe}
                              aria-label={
                                isMe
                                  ? 'You cannot deactivate your own account'
                                  : `Deactivate ${u.name}`
                              }
                              onClick={() => setAction({ kind: 'deactivate', user: u })}
                            >
                              Deactivate
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="secondary"
                              aria-label={`Reactivate ${u.name}`}
                              onClick={() => setAction({ kind: 'reactivate', user: u })}
                            >
                              Reactivate
                            </Button>
                          )}
                          {u.role === 'EVALUATOR' &&
                          !u.isActive &&
                          (u.pendingReplacements ?? 0) > 0 ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              aria-label={`Replacements needed for ${u.name}: ${u.pendingReplacements} empty review slot${u.pendingReplacements === 1 ? '' : 's'}`}
                              onClick={() => setSlotsFor({ id: u.id, name: u.name })}
                            >
                              Replacements needed ({u.pendingReplacements})
                            </Button>
                          ) : null}
                          {u.role === 'ADMIN' && !isMe ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label={`Reset two-factor setup for ${u.name}`}
                              onClick={() => setAction({ kind: 'reset2fa', user: u })}
                            >
                              Reset two-factor
                            </Button>
                          ) : null}
                        </div>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
            <Pagination
              page={users.data.meta.page}
              totalPages={users.data.meta.totalPages}
              totalCount={users.data.meta.totalCount}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>

      {slotsFor ? (
        <VacatedSlotsModal
          userId={slotsFor.id}
          name={slotsFor.name}
          open
          onClose={() => setSlotsFor(null)}
        />
      ) : null}

      <Modal
        open={action !== null}
        onClose={close}
        title={action ? `${COPY[action.kind].title}: ${action.user.name}` : ''}
        description={action ? COPY[action.kind].help : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant={action ? COPY[action.kind].tone : 'primary'}
              disabled={!reasonValid}
              loading={run.isPending}
              onClick={() => action && run.mutate(action)}
            >
              {action ? COPY[action.kind].verb : ''}
            </Button>
          </>
        }
      >
        {run.isError ? (
          <Alert tone="error">
            {toErrorMessage(run.error, 'The action could not be completed.')}
          </Alert>
        ) : null}
        <TextArea
          label="Reason (recorded in the audit trail)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={500}
          help="At least 10 characters."
        />
      </Modal>
    </div>
  );
};
