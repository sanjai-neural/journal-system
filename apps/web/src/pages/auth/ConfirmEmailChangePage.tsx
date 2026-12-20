import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertCircle, CheckCircle, Mail, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.js';
import { AuthService } from '../../services/auth.service.js';
import { toErrorMessage } from '../../utils/errors.js';

/**
 * Public confirmation page for the single-use link sent to a NEW e-mail address (polish batch 1,
 * item 2). Completion revokes every session server-side, so on success this also clears whatever
 * client session happens to be active here, same as a reset-password completion.
 */
export const ConfirmEmailChangePage: React.FC = () => {
  const location = useLocation();
  const { clearSession } = useAuth();
  const [status, setStatus] = useState<'verifying' | 'success' | 'error'>('verifying');
  const [message, setMessage] = useState('');
  const submittedTokenRef = useRef<string | null>(null);

  const confirm = useCallback(
    async (token: string) => {
      if (submittedTokenRef.current === token) return;
      submittedTokenRef.current = token;
      try {
        const result = await AuthService.confirmEmailChange({ token });
        setStatus('success');
        setMessage(result);
        clearSession();
      } catch (err: unknown) {
        setStatus('error');
        setMessage(toErrorMessage(err, 'This link is invalid, expired, or already used.'));
      }
    },
    [clearSession],
  );

  useEffect(() => {
    const token = new URLSearchParams(location.search).get('token');
    if (token) {
      void confirm(token);
    } else {
      setStatus('error');
      setMessage('No confirmation token was found in the link.');
    }
  }, [location.search, confirm]);

  return (
    <div className="max-w-md mx-auto my-12 p-8 bg-white rounded-xl shadow-sm border border-slate-200">
      <div className="text-center mb-8">
        <div className="inline-flex p-3 bg-accent-50 text-accent-700 rounded-xl mb-3 shadow-sm">
          <Mail className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-serif font-bold text-slate-900">Confirm Email Change</h1>
      </div>

      {status === 'verifying' && (
        <div className="py-8 text-center space-y-3">
          <RefreshCw className="w-8 h-8 text-accent-600 animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-700">Confirming your new address...</p>
        </div>
      )}

      {status === 'success' && (
        <div className="py-6 text-center space-y-4">
          <CheckCircle className="w-12 h-12 text-success-600 mx-auto" />
          <h2 className="text-lg font-serif font-bold text-slate-900">Email Address Changed</h2>
          <p className="text-sm text-slate-600">{message}</p>
          <div className="pt-2">
            <Link
              to="/login"
              className="inline-flex items-center justify-center w-full py-2.5 px-4 bg-accent-600 hover:bg-accent-700 text-white font-medium text-sm rounded-lg transition-colors"
            >
              Sign In
            </Link>
          </div>
        </div>
      )}

      {status === 'error' && (
        <div
          role="alert"
          className="p-4 rounded-lg bg-danger-50 border border-danger-200 flex items-start gap-3 text-danger-800 text-sm"
        >
          <AlertCircle className="w-5 h-5 text-danger-600 shrink-0 mt-0.5" />
          <div>{message}</div>
        </div>
      )}
    </div>
  );
};
