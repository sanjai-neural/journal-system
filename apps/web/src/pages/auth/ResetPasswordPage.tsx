import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertCircle, CheckCircle, Lock } from 'lucide-react';
import { AuthService } from '../../services/auth.service.js';
import { PasswordStrength } from '../../components/auth/PasswordStrength.js';
import { toErrorMessage } from '../../utils/errors.js';

export const ResetPasswordPage: React.FC = () => {
  const location = useLocation();
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  useEffect(() => {
    let extracted = window.__JOURNAL_AUTH_TOKEN__;
    if (!extracted) {
      const params = new URLSearchParams(location.search);
      if (params.get('token')) {
        extracted = params.get('token')!;
      } else if (location.hash.includes('token=')) {
        const match = location.hash.match(/[#&]token=([a-fA-F0-9]+)/);
        if (match && match[1]) {
          extracted = match[1];
        }
      }
    }
    if (extracted) {
      setToken(extracted);
    }
  }, [location]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError('Password reset token is missing from the URL.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    if (password.length < 12) {
      setError('Password must be at least 12 characters.');
      return;
    }

    setIsSubmitting(true);

    try {
      await AuthService.resetPassword({ token, password });
      setIsSuccess(true);
      window.__JOURNAL_AUTH_TOKEN__ = undefined;
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Failed to reset password. The link may have expired.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto my-12 p-8 bg-white rounded-xl shadow-sm border border-slate-200">
      <div className="text-center mb-8">
        <div className="inline-flex p-3 bg-slate-900 text-white rounded-xl mb-3 shadow-sm">
          <Lock className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-serif font-bold text-slate-900">Set New Password</h1>
        <p className="text-xs text-slate-500 mt-1">
          Must fulfill the journal's strict 12+ character security standard
        </p>
      </div>

      {isSuccess ? (
        <div className="py-6 text-center space-y-4">
          <CheckCircle className="w-12 h-12 text-success-600 mx-auto" />
          <h2 className="text-lg font-serif font-bold text-slate-900">Password Updated</h2>
          <p className="text-sm text-slate-600">
            Your password has been securely reset. All active sessions have been invalidated.
          </p>
          <div className="pt-4">
            <Link
              to="/login"
              className="inline-flex items-center justify-center w-full py-2.5 px-4 bg-accent-600 hover:bg-accent-700 text-white font-medium text-sm rounded-lg transition-colors"
            >
              Sign In with New Password
            </Link>
          </div>
        </div>
      ) : (
        <>
          {error && (
            <div
              role="alert"
              className="mb-6 p-4 rounded-lg bg-danger-50 border border-danger-200 flex items-start gap-3 text-danger-800 text-sm"
            >
              <AlertCircle className="w-5 h-5 text-danger-600 shrink-0 mt-0.5" />
              <div>{error}</div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {!token && (
              <div>
                <label
                  htmlFor="resetpasswordpage-field-1"
                  className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
                >
                  Reset Token
                </label>
                <input
                  id="resetpasswordpage-field-1"
                  type="text"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste reset token here"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 font-mono text-xs"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="resetpasswordpage-field-2"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
              >
                New Password (Min 12 Characters)
              </label>
              <input
                id="resetpasswordpage-field-2"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label
                htmlFor="resetpasswordpage-field-3"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
              >
                Confirm New Password
              </label>
              <input
                id="resetpasswordpage-field-3"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <PasswordStrength password={password} />

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full mt-4 py-3 px-4 bg-accent-600 hover:bg-accent-700 text-white font-medium text-sm rounded-lg shadow-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              {isSubmitting ? 'Updating Password...' : 'Reset Password'}
            </button>
          </form>
        </>
      )}
    </div>
  );
};
