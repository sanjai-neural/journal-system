import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Copy, Download, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import type { AdminEnrolmentStartDTO, AuthResponseData } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { Alert, Button, TextInput } from '../../components/ui/index.js';
import { Seo } from '../../components/layout/Seo.js';
import { AuthService } from '../../services/auth.service.js';
import { toErrorMessage } from '../../utils/errors.js';
import { homeFor } from '../../utils/portals.js';

type Step =
  | { name: 'credentials' }
  | { name: 'code'; challenge: string; useRecovery: boolean }
  | { name: 'enrolment-code'; challenge: string }
  | { name: 'enrolment-scan'; challenge: string; enrolment: AdminEnrolmentStartDTO }
  | { name: 'recovery-codes'; session: AuthResponseData; codes: string[] };

const SHARED_PAGE =
  'mx-auto my-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 shadow-sm';

/** The secret in groups of four, easier to type into an authenticator app. */
const grouped = (secret: string): string => secret.match(/.{1,4}/g)?.join(' ') ?? secret;

/**
 * Editorial-office sign-in. Deliberately has no registration link, is not linked from any public page, and asks search
 * engines to ignore it. A password alone never signs an administrator in: the server answers with a second step, which
 * is either an authenticator (or recovery) code or, for a first sign-in, enrolment of an authenticator.
 */
export const AdminLoginPage: React.FC = () => {
  const { isAuthenticated, user, completeAdminSignIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [step, setStep] = useState<Step>({ name: 'credentials' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const notice = (location.state as { notice?: string } | null)?.notice;

  // Signed in (here or in another tab): go to the editorial portal, unless the recovery codes are still to be saved.
  useEffect(() => {
    if (!isAuthenticated || !user || step.name === 'recovery-codes') return;
    const home = homeFor(user.role);
    const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
    navigate(from && (from === home || from.startsWith(`${home}/`)) ? from : home, {
      replace: true,
    });
  }, [isAuthenticated, user, step.name, navigate, location]);

  // Each step has its own heading: move focus there so screen-reader and keyboard users land on the new content.
  useEffect(() => {
    heading.current?.focus();
  }, [step.name]);

  useEffect(() => {
    if (step.name !== 'enrolment-scan') return;
    let cancelled = false;
    void QRCode.toDataURL(step.enrolment.otpauthUri, { margin: 1, width: 192 }).then((url) => {
      if (!cancelled) setQr(url);
    });
    return () => {
      cancelled = true;
    };
  }, [step]);

  const go = (next: Step) => {
    setStep(next);
    setValue('');
    setError(null);
  };

  const run = async (action: () => Promise<void>, fallback: string) => {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (err: unknown) {
      setError(toErrorMessage(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const submitCredentials = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const challenge = await AuthService.adminLogin(email, password);
      setPassword('');
      go(
        challenge.status === 'TWO_FACTOR_REQUIRED'
          ? { name: 'code', challenge: challenge.challengeToken, useRecovery: false }
          : { name: 'enrolment-code', challenge: challenge.challengeToken },
      );
    }, 'Sign-in failed. Please check your details and try again.');
  };

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (step.name !== 'code') return;
    void run(async () => {
      const session = await AuthService.adminVerify(
        step.challenge,
        step.useRecovery ? { recoveryCode: value } : { code: value },
      );
      completeAdminSignIn(session);
    }, 'That code was not accepted.');
  };

  const submitEnrolmentCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (step.name !== 'enrolment-code') return;
    void run(async () => {
      const enrolment = await AuthService.adminEnrolStart(step.challenge, value);
      go({ name: 'enrolment-scan', challenge: step.challenge, enrolment });
    }, 'That enrolment code was not accepted.');
  };

  const submitConfirmation = (e: React.FormEvent) => {
    e.preventDefault();
    if (step.name !== 'enrolment-scan') return;
    void run(async () => {
      const result = await AuthService.adminEnrolConfirm(step.challenge, value);
      setSaved(false);
      go({ name: 'recovery-codes', session: result, codes: result.recoveryCodes });
    }, 'That code was not accepted.');
  };

  const downloadCodes = (codes: string[]) => {
    const blob = new Blob(
      [`Recovery codes for ${email}\nEach code works once.\n\n${codes.join('\n')}\n`],
      { type: 'text/plain' },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  };

  const titles: Record<Step['name'], string> = {
    credentials: 'Editorial office sign in',
    code:
      step.name === 'code' && step.useRecovery ? 'Use a recovery code' : 'Two-factor verification',
    'enrolment-code': 'Set up two-factor authentication',
    'enrolment-scan': 'Add your authenticator',
    'recovery-codes': 'Save your recovery codes',
  };
  const descriptions: Record<Step['name'], string> = {
    credentials: 'Restricted to journal administrators.',
    code:
      step.name === 'code' && step.useRecovery
        ? 'Enter one of the recovery codes you saved. Each works once.'
        : 'Enter the 6-digit code from your authenticator app.',
    'enrolment-code':
      'Administrators must use two-factor authentication. Enter the one-time enrolment code you were given.',
    'enrolment-scan':
      'Scan the QR code with an authenticator app, or type the key, then enter the code it shows.',
    'recovery-codes':
      'If you lose your device, each of these codes signs you in once. They are shown only now.',
  };

  return (
    <section aria-labelledby="signin-heading" className={SHARED_PAGE}>
      <Seo title={titles[step.name]} noindex />
      <div className="mb-8 text-center">
        <div
          className="mb-3 inline-flex rounded-xl bg-slate-900 p-3 text-white shadow-sm"
          aria-hidden="true"
        >
          <ShieldCheck className="h-6 w-6" />
        </div>
        <h1
          id="signin-heading"
          ref={heading}
          tabIndex={-1}
          className="font-serif text-2xl font-bold text-slate-900 focus:outline-none"
        >
          {titles[step.name]}
        </h1>
        <p className="mt-1 text-sm text-slate-600">{descriptions[step.name]}</p>
      </div>

      {notice && !error ? (
        <div className="mb-5">
          <Alert tone="success">{notice}</Alert>
        </div>
      ) : null}
      {error ? (
        <div className="mb-5">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}

      {step.name === 'credentials' ? (
        <form onSubmit={submitCredentials} className="space-y-4">
          <TextInput
            label="Email address"
            type="email"
            name="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <div>
            <TextInput
              label="Password"
              type="password"
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className="mt-1.5 text-right text-xs">
              <Link
                to="/forgot-password"
                className="font-medium text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
              >
                Forgot password?
              </Link>
            </p>
          </div>
          <Button
            type="submit"
            loading={busy}
            className="w-full py-2.5"
            icon={busy ? undefined : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      ) : null}

      {step.name === 'code' ? (
        <form onSubmit={submitCode} className="space-y-4">
          <TextInput
            key={step.useRecovery ? 'recovery' : 'totp'}
            label={step.useRecovery ? 'Recovery code' : 'Authenticator code'}
            name={step.useRecovery ? 'recoveryCode' : 'code'}
            autoComplete="one-time-code"
            inputMode={step.useRecovery ? 'text' : 'numeric'}
            required
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            help={step.useRecovery ? 'For example ABCDE-FGH23.' : undefined}
          />
          <Button type="submit" loading={busy} className="w-full py-2.5">
            {busy ? 'Verifying…' : 'Verify'}
          </Button>
          <p className="text-center text-sm">
            <button
              type="button"
              className="font-medium text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
              onClick={() =>
                go({ name: 'code', challenge: step.challenge, useRecovery: !step.useRecovery })
              }
            >
              {step.useRecovery
                ? 'Use my authenticator app instead'
                : 'Use a recovery code instead'}
            </button>
          </p>
        </form>
      ) : null}

      {step.name === 'enrolment-code' ? (
        <form onSubmit={submitEnrolmentCode} className="space-y-4">
          <TextInput
            label="Enrolment code"
            name="enrolmentCode"
            autoComplete="off"
            required
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            help="Printed by the setup command, or given to you by another administrator."
          />
          <Button type="submit" loading={busy} className="w-full py-2.5">
            Continue
          </Button>
        </form>
      ) : null}

      {step.name === 'enrolment-scan' ? (
        <form onSubmit={submitConfirmation} className="space-y-4">
          <div className="flex justify-center">
            {qr ? (
              <img
                src={qr}
                width={192}
                height={192}
                alt="QR code for your authenticator app. The same key is written out below."
                className="rounded-lg border border-slate-200"
              />
            ) : (
              <div className="h-48 w-48 animate-pulse rounded-lg bg-slate-100" aria-hidden="true" />
            )}
          </div>
          <div className="rounded-lg bg-slate-50 p-3 text-center">
            <p className="text-xs text-slate-600">Or type this key into your app</p>
            <p className="mt-1 select-all break-all font-mono text-sm font-semibold tracking-wider text-slate-900">
              {grouped(step.enrolment.secret)}
            </p>
          </div>
          <TextInput
            label="Code from your app"
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" loading={busy} className="w-full py-2.5">
            {busy ? 'Checking…' : 'Turn on two-factor authentication'}
          </Button>
        </form>
      ) : null}

      {step.name === 'recovery-codes' ? (
        <div className="space-y-4">
          <ol
            aria-label="Recovery codes"
            className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-4 font-mono text-sm font-semibold text-slate-900"
          >
            {step.codes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => void navigator.clipboard?.writeText(step.codes.join('\n'))}
            >
              Copy codes
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => downloadCodes(step.codes)}
            >
              Download codes
            </Button>
          </div>
          <label className="flex items-start gap-2 text-sm text-slate-800">
            <input
              type="checkbox"
              className="mt-1"
              checked={saved}
              onChange={(e) => setSaved(e.target.checked)}
            />
            <span>I have saved these recovery codes somewhere safe.</span>
          </label>
          <Button
            className="w-full py-2.5"
            disabled={!saved}
            onClick={() => {
              completeAdminSignIn(step.session);
              setStep({ name: 'credentials' }); // leaves this step, so the redirect to the portal can run
            }}
          >
            Continue to the editorial office
          </Button>
        </div>
      ) : null}

      {step.name !== 'credentials' && step.name !== 'recovery-codes' ? (
        <p className="mt-6 border-t border-slate-200 pt-4 text-center text-sm">
          <button
            type="button"
            className="font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900"
            onClick={() => go({ name: 'credentials' })}
          >
            Start over
          </button>
        </p>
      ) : null}
    </section>
  );
};
