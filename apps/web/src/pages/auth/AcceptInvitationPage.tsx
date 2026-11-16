import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Award, ShieldCheck } from 'lucide-react';
import { AuthService } from '../../services/auth.service.js';
import { PasswordStrength } from '../../components/auth/PasswordStrength.js';
import { toErrorMessage } from '../../utils/errors.js';

export const AcceptInvitationPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const [token, setToken] = useState('');
  const [formData, setFormData] = useState({
    password: '',
    confirmPassword: '',
    salutation: 'Dr.',
    firstName: '',
    lastName: '',
    affiliation: '',
    department: '',
    country: '',
    orcid: '',
  });

  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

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

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError('Invitation token is missing from the invitation link.');
      return;
    }

    if (formData.password !== formData.confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    if (formData.password.length < 12) {
      setError('Password must contain at least 12 characters.');
      return;
    }

    setIsSubmitting(true);

    try {
      await AuthService.acceptInvitation({
        token,
        password: formData.password,
        salutation: formData.salutation,
        firstName: formData.firstName,
        lastName: formData.lastName,
        affiliation: formData.affiliation,
        department: formData.department || undefined,
        country: formData.country,
        orcid: formData.orcid || undefined,
      });

      window.__JOURNAL_AUTH_TOKEN__ = undefined;
      // Navigate to login or evaluator dashboard
      navigate('/evaluator/login', {
        state: {
          notice: 'Invitation accepted successfully. Please sign in to your Evaluator Portal.',
        },
      });
    } catch (err: unknown) {
      setError(
        toErrorMessage(
          err,
          'Failed to accept evaluator invitation. The link may have expired or already been consumed.',
        ),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto my-10 p-8 bg-white rounded-xl shadow-sm border border-slate-200">
      <div className="text-center mb-8">
        <div className="inline-flex p-3 bg-emerald-900 text-white rounded-xl mb-3 shadow-sm">
          <Award className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-serif font-bold text-slate-900">
          Accept Peer Reviewer Appointment
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Complete your academic profile to activate your Evaluator credentials
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-6 p-4 rounded-lg bg-rose-50 border border-rose-200 flex items-start gap-3 text-rose-800 text-sm"
        >
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div>{error}</div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        {!token && (
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Invitation Security Token *
            </label>
            <input
              type="text"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Paste invitation token"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 font-mono text-xs"
            />
          </div>
        )}

        {/* Name & Title */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Salutation
            </label>
            <select
              name="salutation"
              value={formData.salutation}
              onChange={handleChange}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="Dr.">Dr.</option>
              <option value="Prof.">Prof.</option>
              <option value="Mr.">Mr.</option>
              <option value="Ms.">Ms.</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              First Name *
            </label>
            <input
              type="text"
              name="firstName"
              required
              value={formData.firstName}
              onChange={handleChange}
              placeholder="First name"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Last Name *
            </label>
            <input
              type="text"
              name="lastName"
              required
              value={formData.lastName}
              onChange={handleChange}
              placeholder="Last name"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        </div>

        {/* Institution & Country */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Institution / Affiliation *
            </label>
            <input
              type="text"
              name="affiliation"
              required
              value={formData.affiliation}
              onChange={handleChange}
              placeholder="University or Research Lab"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Country *
            </label>
            <input
              type="text"
              name="country"
              required
              value={formData.country}
              onChange={handleChange}
              placeholder="Country"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        </div>

        {/* Department & ORCID */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Department
            </label>
            <input
              type="text"
              name="department"
              value={formData.department}
              onChange={handleChange}
              placeholder="Department or Center"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              ORCID iD (Optional)
            </label>
            <input
              type="text"
              name="orcid"
              value={formData.orcid}
              onChange={handleChange}
              placeholder="0000-0002-1825-0097"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        </div>

        {/* Password */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Choose Password (Min 12 Chars) *
            </label>
            <input
              type="password"
              name="password"
              required
              value={formData.password}
              onChange={handleChange}
              placeholder="••••••••••••"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Confirm Password *
            </label>
            <input
              type="password"
              name="confirmPassword"
              required
              value={formData.confirmPassword}
              onChange={handleChange}
              placeholder="••••••••••••"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        </div>

        <PasswordStrength password={formData.password} />

        <div className="p-4 bg-emerald-50 rounded-lg border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5">
          <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          <div>
            <strong>Double-Blind Confidentiality Covenant:</strong> By accepting this appointment,
            you agree to conduct unbiased, independent reviews and uphold strict author and peer
            anonymity standards.
          </div>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full mt-4 py-3 px-4 bg-emerald-800 hover:bg-emerald-900 text-white font-medium text-sm rounded-lg shadow-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
        >
          {isSubmitting ? 'Activating Credentials...' : 'Accept Appointment & Activate Account'}
          {!isSubmitting && <ArrowRight className="w-4 h-4" />}
        </button>
      </form>
    </div>
  );
};
