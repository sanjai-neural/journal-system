import React, { useState } from 'react';
import { KeyRound, Mail } from 'lucide-react';
import { useAuth } from '../context/AuthContext.js';
import { AuthService } from '../services/auth.service.js';
import { Alert, Button, Card, CardHeader, PageHeader, TextInput } from '../components/ui/index.js';
import { PasswordStrength } from '../components/auth/PasswordStrength.js';
import { toErrorMessage } from '../utils/errors.js';

/**
 * Shared account-security page (polish batch 1, item 2): change password and change e-mail, for any
 * signed-in role. A recent step-up is prompted automatically by the global api-client handler
 * (see AuthContext) when the account has 2FA enrolled, so neither form here needs to know about it.
 */
export const AccountSecurityPage: React.FC = () => {
  const { user } = useAuth();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Account security"
        subtitle={user?.email ? `Signed in as ${user.email}` : undefined}
      />
      <ChangePasswordCard />
      <ChangeEmailCard currentEmail={user?.email} />
    </div>
  );
};

const ChangePasswordCard: React.FC = () => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword !== confirmPassword) {
      setError('The new password and its confirmation do not match.');
      return;
    }

    setBusy(true);
    try {
      const message = await AuthService.changePassword({ currentPassword, newPassword });
      setSuccess(message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Failed to change your password.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Change password"
        subtitle="Signs you out of every other device."
        icon={<KeyRound className="h-4 w-4 text-slate-500" aria-hidden="true" />}
      />
      <form onSubmit={submit} className="space-y-4 p-5">
        {success ? <Alert tone="success">{success}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <TextInput
          label="Current password"
          type="password"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
        <TextInput
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
        <PasswordStrength password={newPassword} />
        <TextInput
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          required
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
        />
        <div className="flex justify-end">
          <Button type="submit" loading={busy}>
            {busy ? 'Changing…' : 'Change password'}
          </Button>
        </div>
      </form>
    </Card>
  );
};

const ChangeEmailCard: React.FC<{ currentEmail?: string }> = ({ currentEmail }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setBusy(true);
    try {
      const message = await AuthService.requestEmailChange({ currentPassword, newEmail });
      setSuccess(message);
      setCurrentPassword('');
      setNewEmail('');
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Failed to request the email change.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader
        title="Change email address"
        subtitle={currentEmail ? `Currently ${currentEmail}` : undefined}
        icon={<Mail className="h-4 w-4 text-slate-500" aria-hidden="true" />}
      />
      <form onSubmit={submit} className="space-y-4 p-5">
        {success ? <Alert tone="success">{success}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Alert tone="info">
          Your current address stays active, and nothing changes, until you click the verification
          link we send to the new address.
        </Alert>
        <TextInput
          label="Current password"
          type="password"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
        <TextInput
          label="New email address"
          type="email"
          autoComplete="email"
          required
          value={newEmail}
          onChange={(e) => setNewEmail(e.target.value)}
        />
        <div className="flex justify-end">
          <Button type="submit" loading={busy}>
            {busy ? 'Sending…' : 'Send verification link'}
          </Button>
        </div>
      </form>
    </Card>
  );
};
