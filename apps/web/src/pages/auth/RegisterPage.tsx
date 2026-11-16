import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, BookOpen } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.js';
import { PasswordStrength } from '../../components/auth/PasswordStrength.js';
import { Button, SelectInput, TextInput } from '../../components/ui/index.js';
import { toErrorMessage } from '../../utils/errors.js';

export const RegisterPage: React.FC = () => {
  const { register, isAuthenticated } = useAuth();
  const navigate = useNavigate();

  const [formData, setFormData] = useState({
    email: '',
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

  React.useEffect(() => {
    if (isAuthenticated) {
      navigate('/author', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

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
      await register({
        email: formData.email,
        password: formData.password,
        salutation: formData.salutation,
        firstName: formData.firstName,
        lastName: formData.lastName,
        affiliation: formData.affiliation,
        department: formData.department || undefined,
        country: formData.country,
        orcid: formData.orcid || undefined,
      });
      navigate('/author');
    } catch (err: unknown) {
      setError(
        toErrorMessage(
          err,
          'Failed to create author account. Please check the form and try again.',
        ),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto my-10 p-8 bg-white rounded-xl shadow-sm border border-slate-200">
      <div className="text-center mb-8">
        <div className="inline-flex p-3 bg-slate-900 text-white rounded-xl mb-3 shadow-sm">
          <BookOpen className="w-6 h-6" />
        </div>
        <h1 className="text-2xl font-serif font-bold text-slate-900">
          Author Account Registration
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Join our scholarly contributor community and submit research manuscripts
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
            <option value="Mx.">Mx.</option>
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
            label="Email address"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={formData.email}
            onChange={handleChange}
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
            label="Affiliation"
            name="affiliation"
            autoComplete="organization"
            required
            value={formData.affiliation}
            onChange={handleChange}
            help="University or research institute."
          />
          <TextInput
            label="Department (optional)"
            name="department"
            value={formData.department}
            onChange={handleChange}
            help="Faculty or research group."
          />
        </div>
        <TextInput
          label="ORCID iD (optional)"
          name="orcid"
          inputMode="numeric"
          value={formData.orcid}
          onChange={handleChange}
          help="Format: 0000-0002-1825-0097."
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

        <Button
          type="submit"
          loading={isSubmitting}
          className="mt-2 w-full py-3"
          icon={isSubmitting ? undefined : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
        >
          {isSubmitting ? 'Registering account…' : 'Create Author Account'}
        </Button>
      </form>

      <div className="mt-8 pt-6 border-t border-slate-200 text-center text-xs text-slate-500">
        Already registered?{' '}
        <Link to="/author/login" className="text-indigo-600 font-semibold hover:text-indigo-800">
          Sign In
        </Link>
      </div>
    </div>
  );
};
