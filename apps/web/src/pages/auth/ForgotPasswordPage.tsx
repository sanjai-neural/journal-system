import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle, KeyRound, Mail } from 'lucide-react';
import { AuthService } from '../../services/auth.service.js';

export const ForgotPasswordPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await AuthService.forgotPassword({ email });
    } catch {
      // Intentionally suppress errors to preserve anti-enumeration parity
    } finally {
      setIsSubmitting(false);
      setSubmitted(true);
    }
  };

  return (
    <div className="max-w-md mx-auto my-12 p-8 bg-white rounded-xl shadow-sm border border-slate-200">
      <div className="text-center mb-8">
        <div className="inline-flex p-3 bg-slate-900 text-white rounded-xl mb-3 shadow-sm">
          <KeyRound className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-serif font-bold text-slate-900">Password Recovery</h1>
        <p className="text-xs text-slate-500 mt-1">
          Recover access to your academic journal account
        </p>
      </div>

      {submitted ? (
        <div className="py-6 text-center space-y-4">
          <CheckCircle className="w-12 h-12 text-success-600 mx-auto" />
          <h2 className="text-lg font-serif font-bold text-slate-900">Instructions Dispatched</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            If an account exists for <strong>{email}</strong>, a secure password reset link has been
            dispatched to that address. The link remains valid for 1 hour.
          </p>
          <div className="pt-4">
            <Link
              to="/login"
              className="inline-flex items-center justify-center w-full py-2.5 px-4 bg-accent-600 hover:bg-accent-700 text-white font-medium text-sm rounded-lg transition-colors"
            >
              Return to Sign In
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="forgotpasswordpage-field-1"
              className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5"
            >
              Account Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
              <input
                id="forgotpasswordpage-field-1"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="scholar@university.edu"
                className="w-full pl-10 pr-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 px-4 bg-accent-600 hover:bg-accent-700 text-white font-medium text-sm rounded-lg shadow-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
          >
            {isSubmitting ? 'Dispatching Instructions...' : 'Send Reset Link'}
          </button>

          <div className="pt-4 text-center">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Sign In
            </Link>
          </div>
        </form>
      )}
    </div>
  );
};
