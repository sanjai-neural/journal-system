import React, { useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight } from 'lucide-react';
import { PaperDTO } from '@journal/shared-types';
import { toErrorMessage } from '../../../utils/errors.js';

interface PaperDetailsStepProps {
  paper?: PaperDTO;
  heading: string;
  description: string;
  onSave: (fields: { title: string; abstract: string; keywords: string[] }) => Promise<PaperDTO>;
  onSaved: (paper: PaperDTO) => void;
  onBack: () => void;
}

/**
 * Shared "Details" step (title, abstract, keywords) for both the journal and conference submission
 * wizards (design §4.1 — steps 2-4 reused unchanged). Fires the caller's own create-or-update call, which
 * already knows the rest of the fields (journal/issue/category, or conference/track) from its own step 1.
 */
export const PaperDetailsStep: React.FC<PaperDetailsStepProps> = ({
  paper,
  heading,
  description,
  onSave,
  onSaved,
  onBack,
}) => {
  const [title, setTitle] = useState(paper?.title ?? '');
  const [abstract, setAbstract] = useState(paper?.abstract ?? '');
  const [keywordInput, setKeywordInput] = useState('');
  const [keywords, setKeywords] = useState<string[]>(paper?.keywords ?? []);
  const [stepError, setStepError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleAddKeyword = () => {
    if (!keywordInput.trim()) return;
    if (keywords.includes(keywordInput.trim())) return;
    if (keywords.length >= 10) {
      setStepError('Maximum 10 keywords allowed.');
      return;
    }
    setKeywords([...keywords, keywordInput.trim()]);
    setKeywordInput('');
  };

  const handleRemoveKeyword = (tag: string) => {
    setKeywords(keywords.filter((k) => k !== tag));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStepError(null);
    if (title.trim().length < 10) {
      setStepError('Title must be at least 10 characters long.');
      return;
    }
    if (abstract.trim().length < 50) {
      setStepError('Abstract must be at least 50 characters long.');
      return;
    }
    if (keywords.length === 0) {
      setStepError('At least one keyword is required.');
      return;
    }
    try {
      setIsSubmitting(true);
      const saved = await onSave({ title: title.trim(), abstract: abstract.trim(), keywords });
      onSaved(saved);
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to save manuscript details.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
      <h2 className="text-lg font-serif font-bold text-slate-900 mb-1 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2">
        {heading}
      </h2>
      <p className="text-xs text-slate-500 mb-6">{description}</p>

      {stepError && (
        <div
          role="alert"
          className="mb-4 p-4 bg-danger-50 border border-danger-200 rounded-xl flex items-center gap-3 text-sm text-danger-700"
        >
          <AlertCircle className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
          <span>{stepError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label
            htmlFor="paper-details-title"
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
          >
            Manuscript Title *
          </label>
          <input
            id="paper-details-title"
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Advances in Quantum Error Correction via Topological Qubits"
            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
          />
          <span className="text-xs text-slate-500 mt-1 block">
            Minimum 10 characters ({title.length} characters)
          </span>
        </div>

        <div>
          <label
            htmlFor="paper-details-abstract"
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
          >
            Abstract *
          </label>
          <textarea
            id="paper-details-abstract"
            required
            rows={6}
            value={abstract}
            onChange={(e) => setAbstract(e.target.value)}
            placeholder="Provide a comprehensive summary of the research background, methodology, results, and scientific contribution..."
            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
          />
          <span className="text-xs text-slate-500 mt-1 block">
            Minimum 50 characters ({abstract.length} characters)
          </span>
        </div>

        <div>
          <label
            htmlFor="paper-details-keyword"
            className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
          >
            Keywords *
          </label>
          <div className="flex gap-2 mb-2">
            <input
              id="paper-details-keyword"
              type="text"
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddKeyword();
                }
              }}
              placeholder="Type a keyword and press Add..."
              className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
            />
            <button
              type="button"
              onClick={handleAddKeyword}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-sm font-medium rounded-lg transition-colors"
            >
              Add
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {keywords.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50 text-indigo-700 text-xs rounded-md border border-indigo-200"
              >
                {tag}
                <button
                  type="button"
                  onClick={() => handleRemoveKeyword(tag)}
                  className="text-indigo-600 hover:text-indigo-700"
                >
                  &times;
                </button>
              </span>
            ))}
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex justify-between">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm hover:bg-slate-50 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50"
          >
            {paper ? 'Save & Continue' : 'Create Draft & Continue'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
};
