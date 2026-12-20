import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertCircle, CheckCircle, Mail, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.js';
import { AuthService } from '../../services/auth.service.js';
import { toErrorMessage, toErrorStatus } from '../../utils/errors.js';

const TOKEN_IN_HASH = /[#&]token=([a-fA-F0-9]+)/;

/**
 * Reads the verification token exactly once from wherever it currently lives and removes it from
 * every location it could be re-read from (global handoff slot and the address bar), so a token is
 * never left lying around in history or memory (TC-09).
 */
function consumeTokenFromEnvironment(search: string, hash: string): string | null {
  let token: string | null = window.__JOURNAL_AUTH_TOKEN__ ?? null;
  window.__JOURNAL_AUTH_TOKEN__ = undefined;

  if (!token) {
    const params = new URLSearchParams(search);
    const fromQuery = params.get('token');
    const fromHash = hash.match(TOKEN_IN_HASH)?.[1];
    token = fromQuery ?? fromHash ?? null;

    if (token) {
      params.delete('token');
      const cleanSearch = params.toString();
      const cleanHash = hash.replace(TOKEN_IN_HASH, '');
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${cleanHash}`,
      );
    }
  }
  return token;
}

export const VerifyEmailPage: React.FC = () => {
  const location = useLocation();
  const { reloadUser } = useAuth();
  const [token, setToken] = useState<string>('');
  const [resendEmail, setResendEmail] = useState<string>('');
  const [status, setStatus] = useState<'idle' | 'verifying' | 'success' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [isResending, setIsResending] = useState(false);
  // Verification tokens are single-use: remember what has already been submitted so that
  // re-running effects (React StrictMode, location changes) can never spend a token twice.
  const submittedTokenRef = useRef<string | null>(null);

  const verifyToken = useCallback(
    async (tok: string) => {
      if (submittedTokenRef.current === tok) return;
      submittedTokenRef.current = tok;
      setStatus('verifying');
      setErrorMessage('');
      try {
        await AuthService.verifyEmail({ token: tok });
      } catch (err: unknown) {
        setStatus('error');
        setErrorMessage(toErrorMessage(err, 'Verification link is invalid or has expired.'));
        // The server never saw a definitive answer (network failure): allow the same token again.
        if (toErrorStatus(err) === undefined) {
          submittedTokenRef.current = null;
        }
        return;
      }
      setStatus('success');
      // If the person is signed in, pick up the newly verified state so gated actions unlock immediately.
      // A failure here must never turn a successful verification into an error screen.
      try {
        await reloadUser();
      } catch {
        /* the next navigation or token refresh will re-read the user */
      }
    },
    [reloadUser],
  );

  useEffect(() => {
    const extractedToken = consumeTokenFromEnvironment(location.search, location.hash);
    if (extractedToken) {
      setToken(extractedToken);
      void verifyToken(extractedToken);
    }
  }, [location.search, location.hash, verifyToken]);

  const handleManualVerify = (e: React.FormEvent) => {
    e.preventDefault();
    if (token) {
      verifyToken(token);
    }
  };

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resendEmail) return;
    setIsResending(true);
    setResendMessage(null);
    try {
      await AuthService.resendVerification({ email: resendEmail });
      setResendMessage('Verification email dispatched. Please inspect your inbox.');
    } catch {
      setResendMessage('Failed to dispatch verification email. Please verify the address.');
    } finally {
      setIsResending(false);
    }
  };

  return (
    <div className="max-w-md mx-auto my-12 p-8 bg-white rounded-xl shadow-sm border border-slate-200">
      <div className="text-center mb-8">
        <div className="inline-flex p-3 bg-accent-50 text-accent-700 rounded-xl mb-3 shadow-sm">
          <Mail className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-serif font-bold text-slate-900">Email Verification</h1>
        <p className="text-xs text-slate-500 mt-1">
          Validate your institutional email to enable submission privileges
        </p>
      </div>

      {status === 'verifying' && (
        <div className="py-8 text-center space-y-3">
          <RefreshCw className="w-8 h-8 text-accent-600 animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-700">Verifying security token...</p>
        </div>
      )}

      {status === 'success' && (
        <div className="py-6 text-center space-y-4">
          <CheckCircle className="w-12 h-12 text-success-600 mx-auto" />
          <h2 className="text-lg font-serif font-bold text-slate-900">
            Email Verified Successfully
          </h2>
          <p className="text-sm text-slate-600">
            Your institutional email is confirmed. You now have full submission privileges.
          </p>
          <div className="pt-2">
            <Link
              to="/author"
              className="inline-flex items-center justify-center w-full py-2.5 px-4 bg-accent-600 hover:bg-accent-700 text-white font-medium text-sm rounded-lg transition-colors"
            >
              Go to Author Dashboard
            </Link>
          </div>
        </div>
      )}

      {status === 'error' && (
        <div className="space-y-6">
          <div
            role="alert"
            className="p-4 rounded-lg bg-danger-50 border border-danger-200 flex items-start gap-3 text-danger-800 text-sm"
          >
            <AlertCircle className="w-5 h-5 text-danger-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Verification Failed</p>
              <p className="text-xs mt-0.5">{errorMessage}</p>
            </div>
          </div>

          <form onSubmit={handleResend} className="space-y-3 pt-2 border-t border-slate-200">
            <p className="text-xs text-slate-600 font-medium">
              Need a fresh verification email? Enter your address:
            </p>
            <input
              type="email"
              required
              value={resendEmail}
              onChange={(e) => setResendEmail(e.target.value)}
              placeholder="scholar@university.edu"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            {resendMessage && (
              <p className="text-xs text-accent-700 font-medium">{resendMessage}</p>
            )}
            <button
              type="submit"
              disabled={isResending}
              className="w-full py-2.5 px-4 bg-accent-600 hover:bg-accent-700 text-white font-medium text-sm rounded-lg transition-colors disabled:opacity-50"
            >
              {isResending ? 'Sending...' : 'Request New Verification Link'}
            </button>
          </form>
        </div>
      )}

      {status === 'idle' && (
        <form onSubmit={handleManualVerify} className="space-y-4">
          <p className="text-xs text-slate-600">
            Paste the verification token received in your institutional email:
          </p>
          <input
            type="text"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="64-character verification token"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 font-mono text-xs"
          />
          <button
            type="submit"
            className="w-full py-2.5 px-4 bg-accent-600 hover:bg-accent-700 text-white font-medium text-sm rounded-lg transition-colors"
          >
            Verify Email
          </button>
        </form>
      )}
    </div>
  );
};
