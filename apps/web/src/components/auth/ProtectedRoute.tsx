import React, { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { UserRole } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { loginPathForUrl } from '../../utils/portals.js';
import { AlertTriangle, CheckCircle, RefreshCw } from 'lucide-react';

interface ProtectedRouteProps {
  allowedRoles?: UserRole[];
  children: React.ReactNode;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ allowedRoles, children }) => {
  const { user, isAuthenticated, isLoading, authState, resendVerification } = useAuth();
  const location = useLocation();
  const [resending, setResending] = useState(false);
  const [resendStatus, setResendStatus] = useState<string | null>(null);

  // 1. Loading Skeleton during INITIALIZING or REFRESHING
  if (isLoading || authState === 'INITIALIZING') {
    return (
      <div
        className="min-h-[50vh] flex flex-col items-center justify-center p-8 text-center"
        role="status"
        aria-live="polite"
      >
        <div className="w-12 h-12 border-4 border-academic-primary/20 border-t-academic-primary rounded-full animate-spin mb-4" />
        <p className="text-academic-secondary font-serif text-lg tracking-wide">
          Verifying editorial authorization...
        </p>
      </div>
    );
  }

  // 2. Unauthenticated Redirect
  if (!isAuthenticated || !user) {
    return <Navigate to={loginPathForUrl(location.pathname)} state={{ from: location }} replace />;
  }

  // 3. Role Boundary Enforcement
  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    return <Navigate to="/unauthorized" state={{ attemptedRole: user.role }} replace />;
  }

  const handleResend = async () => {
    try {
      setResending(true);
      setResendStatus(null);
      await resendVerification(user.email);
      setResendStatus('Verification link dispatched. Please check your institutional inbox.');
    } catch {
      setResendStatus('Failed to dispatch verification email. Please try again later.');
    } finally {
      setResending(false);
    }
  };

  return (
    <>
      {/* Unverified Email Warning Banner for Authors */}
      {user.role === 'AUTHOR' && !user.isEmailVerified && (
        <aside
          role="alert"
          aria-label="Email verification notice"
          className="bg-amber-50 border-b border-amber-200 px-6 py-3"
        >
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-amber-900">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              <span>
                <strong>Action Required:</strong> Institutional email verification pending.
                Manuscript submission is restricted until verified.
              </span>
            </div>
            <div className="flex items-center gap-3">
              {resendStatus ? (
                <span className="text-xs font-medium text-amber-800 flex items-center gap-1">
                  <CheckCircle className="w-4 h-4 text-success-600" />
                  {resendStatus}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resending}
                  className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-semibold rounded border border-amber-300 transition-colors disabled:opacity-50"
                >
                  {resending ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
                  Resend Verification Email
                </button>
              )}
            </div>
          </div>
        </aside>
      )}

      {children}
    </>
  );
};
