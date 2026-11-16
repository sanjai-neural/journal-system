import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { PortalRole } from '@journal/shared-types';
import { useAuth } from '../../context/AuthContext.js';
import { Alert, Button, TextInput } from '../../components/ui/index.js';
import { Seo } from '../../components/layout/Seo.js';
import { toErrorMessage } from '../../utils/errors.js';
import { homeFor } from '../../utils/portals.js';

interface PortalSignInPageProps {
  portal: PortalRole;
  title: string;
  description: string;
  icon: React.ReactNode;
  /** Secondary links that belong to this portal only (register, apply, …). */
  footer?: React.ReactNode;
  /** Keep the page out of search results (used by the administrator page). */
  noindex?: boolean;
  /** Show the "Forgot password?" link (the reset flow itself is role-agnostic). */
  showForgotPassword?: boolean;
}

/**
 * One sign-in form for every portal. The page tells the server which portal it is for; the server accepts only an
 * account holding exactly that role and answers every other case with the same generic message.
 */
export const PortalSignInPage: React.FC<PortalSignInPageProps> = ({
  portal,
  title,
  description,
  icon,
  footer,
  noindex = false,
  showForgotPassword = true,
}) => {
  const { login, isAuthenticated, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const notice = (location.state as { notice?: string } | null)?.notice;

  // Already signed in: go to the person's own portal (or back to where they were sent from, within it).
  useEffect(() => {
    if (!isAuthenticated || !user) return;
    const home = homeFor(user.role);
    const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
    navigate(from && (from === home || from.startsWith(`${home}/`)) ? from : home, {
      replace: true,
    });
  }, [isAuthenticated, user, navigate, location]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await login({ email, password, portal });
      // Navigation happens in the effect above once the session is established.
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Sign-in failed. Please check your details and try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section
      aria-labelledby="signin-heading"
      className="mx-auto my-10 w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 shadow-sm"
    >
      <Seo title={title} noindex={noindex} />
      <div className="mb-8 text-center">
        <div
          className="mb-3 inline-flex rounded-xl bg-slate-900 p-3 text-white shadow-sm"
          aria-hidden="true"
        >
          {icon}
        </div>
        <h1 id="signin-heading" className="font-serif text-2xl font-bold text-slate-900">
          {title}
        </h1>
        <p className="mt-1 text-sm text-slate-600">{description}</p>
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

      <form onSubmit={handleSubmit} className="space-y-4">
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
          {showForgotPassword ? (
            <p className="mt-1.5 text-right text-xs">
              <Link
                to="/forgot-password"
                className="font-medium text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
              >
                Forgot password?
              </Link>
            </p>
          ) : null}
        </div>
        <Button
          type="submit"
          loading={isSubmitting}
          className="w-full py-2.5"
          icon={isSubmitting ? undefined : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
        >
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      {footer ? (
        <div className="mt-8 border-t border-slate-200 pt-6 text-center text-sm text-slate-600">
          {footer}
        </div>
      ) : null}
    </section>
  );
};
