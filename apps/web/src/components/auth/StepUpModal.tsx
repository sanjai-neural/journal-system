import React, { useState } from 'react';
import { Modal } from '../ui/Modal.js';
import { Button, TextInput } from '../ui/index.js';
import { AuthService } from '../../services/auth.service.js';
import { toErrorMessage } from '../../utils/errors.js';

interface StepUpModalProps {
  open: boolean;
  onVerified: () => void;
  onCancel: () => void;
}

/**
 * Recent-2FA step-up prompt: shown when a sensitive admin action is refused with 403 STEP_UP_REQUIRED.
 * `TextInput`'s own `error` prop already renders with `role="alert"` (an assertive live region), so a typo
 * or an expired code is announced without any extra markup here.
 */
export const StepUpModal: React.FC<StepUpModalProps> = ({ open, onVerified, onCancel }) => {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setCode('');
    setError(null);
    onCancel();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await AuthService.adminStepUp(code);
      setCode('');
      onVerified();
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'That code was not accepted.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Confirm your identity"
      description="This action needs a fresh authenticator code. Enter the 6-digit code from your authenticator app."
      onClose={close}
      size="sm"
    >
      <form onSubmit={submit} className="space-y-4">
        <TextInput
          label="Authenticator code"
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          required
          data-autofocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={error}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {busy ? 'Verifying…' : 'Verify'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
