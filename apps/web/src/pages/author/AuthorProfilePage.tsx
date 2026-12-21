import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Loader2, User } from 'lucide-react';
import { useAuthorProfile, usePaperMutations } from '../../hooks/usePapers.js';
import { toErrorMessage } from '../../utils/errors.js';

export const AuthorProfilePage: React.FC = () => {
  const { data: profile, isLoading } = useAuthorProfile();
  const { updateProfile } = usePaperMutations();

  const [formData, setFormData] = useState({
    salutation: 'Dr.',
    firstName: '',
    lastName: '',
    affiliation: '',
    department: '',
    country: '',
    orcid: '',
    biography: '',
  });

  const [savedSuccess, setSavedSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      setFormData({
        salutation: profile.salutation || 'Dr.',
        firstName: profile.firstName || '',
        lastName: profile.lastName || '',
        affiliation: profile.affiliation || '',
        department: profile.department || '',
        country: profile.country || '',
        orcid: profile.orcid || '',
        biography: profile.biography || '',
      });
    }
  }, [profile]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedSuccess(false);

    try {
      await updateProfile.mutateAsync({
        ...formData,
        orcid: formData.orcid.trim() || null,
        department: formData.department.trim() || null,
        biography: formData.biography.trim() || null,
      });
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 4000);
    } catch (err: unknown) {
      setError(toErrorMessage(err, 'Failed to update profile.'));
    }
  };

  if (isLoading) {
    return (
      <div className="p-16 text-center">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-600 mx-auto mb-2" />
        <p className="text-sm text-slate-500">Loading author profile...</p>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
        <Link
          to="/author"
          className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
          aria-label="Back to dashboard"
        >
          <ArrowLeft className="w-5 h-5" aria-hidden="true" />
        </Link>
        <div>
          <div className="flex items-center gap-2">
            <User className="w-4 h-4 text-indigo-600" />
            <h1 className="text-xl font-serif font-bold text-slate-900">Author Profile</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Maintain your academic credentials, university affiliation, and ORCID identifier.
          </p>
        </div>
      </div>

      {savedSuccess && (
        <div className="p-3 bg-success-50 border border-success-200 text-success-800 rounded-lg text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-success-600 flex-shrink-0" />
          <span>Profile updated successfully!</span>
        </div>
      )}

      {error && (
        <div className="p-3 bg-danger-50 border border-danger-200 text-danger-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-4 text-xs"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor="authorprofilepage-field-1"
              className="block font-semibold text-slate-700 mb-1"
            >
              Salutation
            </label>
            <select
              id="authorprofilepage-field-1"
              value={formData.salutation}
              onChange={(e) => setFormData({ ...formData, salutation: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white outline-none focus:ring-1 focus:ring-indigo-500"
            >
              <option value="Dr.">Dr.</option>
              <option value="Prof.">Prof.</option>
              <option value="Mr.">Mr.</option>
              <option value="Ms.">Ms.</option>
            </select>
          </div>
          <div>
            <label
              htmlFor="authorprofilepage-field-2"
              className="block font-semibold text-slate-700 mb-1"
            >
              First Name *
            </label>
            <input
              id="authorprofilepage-field-2"
              type="text"
              required
              value={formData.firstName}
              onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>
          <div>
            <label
              htmlFor="authorprofilepage-field-3"
              className="block font-semibold text-slate-700 mb-1"
            >
              Last Name *
            </label>
            <input
              id="authorprofilepage-field-3"
              type="text"
              required
              value={formData.lastName}
              onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="authorprofilepage-field-4"
            className="block font-semibold text-slate-700 mb-1"
          >
            Affiliation / Institution *
          </label>
          <input
            id="authorprofilepage-field-4"
            type="text"
            required
            value={formData.affiliation}
            onChange={(e) => setFormData({ ...formData, affiliation: e.target.value })}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="authorprofilepage-field-5"
              className="block font-semibold text-slate-700 mb-1"
            >
              Department
            </label>
            <input
              id="authorprofilepage-field-5"
              type="text"
              value={formData.department}
              onChange={(e) => setFormData({ ...formData, department: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>
          <div>
            <label
              htmlFor="authorprofilepage-field-6"
              className="block font-semibold text-slate-700 mb-1"
            >
              Country *
            </label>
            <input
              id="authorprofilepage-field-6"
              type="text"
              required
              value={formData.country}
              onChange={(e) => setFormData({ ...formData, country: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="authorprofilepage-field-7"
            className="block font-semibold text-slate-700 mb-1"
          >
            ORCID iD
          </label>
          <input
            id="authorprofilepage-field-7"
            type="text"
            placeholder="0000-0002-1825-0097"
            value={formData.orcid}
            onChange={(e) => setFormData({ ...formData, orcid: e.target.value })}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <div>
          <label
            htmlFor="authorprofilepage-field-8"
            className="block font-semibold text-slate-700 mb-1"
          >
            Academic Biography
          </label>
          <textarea
            id="authorprofilepage-field-8"
            rows={4}
            value={formData.biography}
            onChange={(e) => setFormData({ ...formData, biography: e.target.value })}
            placeholder="Research interests, background..."
            className="w-full px-3 py-2 border border-slate-300 rounded-lg outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <div className="pt-3 border-t border-slate-100 flex justify-end">
          <button
            type="submit"
            disabled={updateProfile.isPending}
            className="px-6 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50"
          >
            {updateProfile.isPending ? 'Saving...' : 'Save Profile Changes'}
          </button>
        </div>
      </form>
    </div>
  );
};
