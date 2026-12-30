import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Award, ShieldCheck } from 'lucide-react';
import { AuthService } from '../../services/auth.service.js';
import { PhotoField } from '../../components/ReviewerPhoto.js';
import { PasswordStrength } from '../../components/auth/PasswordStrength.js';
import { Button, SelectInput, TextInput } from '../../components/ui/index.js';
import { toErrorMessage } from '../../utils/errors.js';

export const AcceptInvitationPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();

  const [token, setToken] = useState('');
  // true when the token arrived with the link; the manual field is shown only otherwise (and stays while typing)
  const [tokenProvided, setTokenProvided] = useState(false);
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
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoProblem, setPhotoProblem] = useState<string | null>(null);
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
      setTokenProvided(true);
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

    if (!photo) {
      setPhotoProblem((p) => p ?? 'Add a profile photo to continue.');
      return;
    }

    setIsSubmitting(true);

    try {
      await AuthService.acceptInvitation(
        {
          token,
          password: formData.password,
          salutation: formData.salutation,
          firstName: formData.firstName,
          lastName: formData.lastName,
          affiliation: formData.affiliation,
          department: formData.department || undefined,
          country: formData.country,
          orcid: formData.orcid || undefined,
        },
        photo,
      );

      window.__JOURNAL_AUTH_TOKEN__ = undefined;
      // Navigate to login or evaluator dashboard
      navigate('/evaluator/login', {
        state: {
          notice: 'Invitation accepted successfully. Please sign in to your Reviewer Portal.',
        },
      });
    } catch (err: unknown) {
      setError(
        toErrorMessage(
          err,
          'Failed to accept reviewer invitation. The link may have expired or already been consumed.',
        ),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto my-10 p-8 bg-white rounded-xl shadow-sm border border-slate-200">
      <div className="text-center mb-8">
        <div className="inline-flex p-3 bg-success-900 text-white rounded-xl mb-3 shadow-sm">
          <Award className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-serif font-bold text-slate-900">
          Accept Peer Reviewer Appointment
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Complete your academic profile to activate your Reviewer credentials
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-6 p-4 rounded-lg bg-danger-50 border border-danger-200 flex items-start gap-3 text-danger-800 text-sm"
        >
          <AlertCircle className="w-5 h-5 text-danger-600 shrink-0 mt-0.5" />
          <div>{error}</div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        {!tokenProvided && (
          <TextInput
            label="Invitation security token"
            name="token"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            help="Paste the token from your invitation e-mail."
            className="font-mono"
          />
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <SelectInput
            label="Salutation"
            name="salutation"
            autoComplete="honorific-prefix"
            value={formData.salutation}
            onChange={handleChange}
          >
            <option value="Dr.">Dr.</option>
            <option value="Prof.">Prof.</option>
            <option value="Mr.">Mr.</option>
            <option value="Ms.">Ms.</option>
          </SelectInput>
          <TextInput
            label="First name"
            name="firstName"
            autoComplete="given-name"
            required
            value={formData.firstName}
            onChange={handleChange}
          />
          <TextInput
            label="Last name"
            name="lastName"
            autoComplete="family-name"
            required
            value={formData.lastName}
            onChange={handleChange}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            label="Affiliation"
            name="affiliation"
            autoComplete="organization"
            required
            value={formData.affiliation}
            onChange={handleChange}
            help="University or research lab."
          />
          <TextInput
            label="Country"
            name="country"
            autoComplete="country-name"
            required
            value={formData.country}
            onChange={handleChange}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            label="Department (optional)"
            name="department"
            value={formData.department}
            onChange={handleChange}
          />
          <TextInput
            label="ORCID iD (optional)"
            name="orcid"
            inputMode="numeric"
            value={formData.orcid}
            onChange={handleChange}
            help="Format: 0000-0002-1825-0097."
          />
        </div>
        <PhotoField
          required
          file={photo}
          onChange={setPhoto}
          error={photoProblem}
          onError={setPhotoProblem}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextInput
            label="Password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            value={formData.password}
            onChange={handleChange}
          />
          <TextInput
            label="Confirm password"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            required
            value={formData.confirmPassword}
            onChange={handleChange}
          />
        </div>

        <PasswordStrength password={formData.password} />

        <div className="flex items-start gap-2.5 rounded-lg border border-success-200 bg-success-50 p-4 text-xs text-success-900">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-success-700" aria-hidden="true" />
          <div>
            <strong>Double-Blind Confidentiality Covenant:</strong> By accepting this appointment,
            you agree to conduct unbiased, independent reviews and uphold strict author and peer
            anonymity standards.
          </div>
        </div>

        <Button type="submit" variant="success" loading={isSubmitting} className="mt-2 w-full py-3">
          {isSubmitting ? 'Activating credentials…' : 'Accept Appointment & Activate Account'}
        </Button>
      </form>
    </div>
  );
};
