import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, FileText, Send, Users } from 'lucide-react';
import { PaperDTO } from '@journal/shared-types';
import { papersApi } from '../../services/papers.api.js';
import {
  useAuthorJournalIssues,
  useAuthorJournalSubjectCategories,
  useAuthorJournalVolumes,
  useAuthorJournals,
} from '../../hooks/useAuthorJournals.js';
import { PaperDetailsStep } from './submission-steps/PaperDetailsStep.js';
import { AuthorsAndFilesStep } from './submission-steps/AuthorsAndFilesStep.js';
import { ReviewSubmitStep } from './submission-steps/ReviewSubmitStep.js';

interface JournalSubmissionWizardProps {
  initialPaper?: PaperDTO;
}

const STEPS = [
  { step: 1, title: 'Paper Position', icon: FileText },
  { step: 2, title: 'Journal Details', icon: FileText },
  { step: 3, title: 'Authors & Files', icon: Users },
  { step: 4, title: 'Review & Submit', icon: Send },
] as const;

/**
 * "Submit to a journal" (design §4.1/§4.2): journal -> volume filter -> issue -> subject area, then the
 * shared details/authors-files/review steps. No shared choose-journal-or-conference step or component with
 * the conference wizard at all — this is its own entry point, matching the two-entry-points author
 * dashboard (R3).
 */
export const JournalSubmissionWizard: React.FC<JournalSubmissionWizardProps> = ({
  initialPaper,
}) => {
  const navigate = useNavigate();
  const [currentStep, setCurrentStep] = useState<number>(initialPaper ? 2 : 1);
  const [paper, setPaper] = useState<PaperDTO | undefined>(initialPaper);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  // Step 1: Paper position (journal -> volume filter -> issue -> subject area; cascades reset on journal change)
  const [journalId, setJournalId] = useState(initialPaper?.journal?.id ?? '');
  const [volumeFilter, setVolumeFilter] = useState('');
  const [issueId, setIssueId] = useState(initialPaper?.requestedIssueId ?? '');
  const [subjectCategoryId, setSubjectCategoryId] = useState(initialPaper?.subjectCategoryId ?? '');
  const [positionError, setPositionError] = useState<string | null>(null);
  const journalLocked = Boolean(paper);

  const { data: journals, isLoading: journalsLoading } = useAuthorJournals();
  const { data: volumes } = useAuthorJournalVolumes(journalId);
  const { data: issues } = useAuthorJournalIssues(journalId, volumeFilter || undefined);
  const { data: subjectCategories, isFetched: categoriesFetched } =
    useAuthorJournalSubjectCategories(journalId);
  const noSubjectCategoriesYet =
    Boolean(journalId) && categoriesFetched && (subjectCategories?.length ?? 0) === 0;

  const handleJournalChange = (id: string) => {
    setJournalId(id);
    setVolumeFilter('');
    setIssueId('');
    setSubjectCategoryId('');
  };

  const handlePositionContinue = () => {
    setPositionError(null);
    if (!journalId) {
      setPositionError('Choose a journal.');
      return;
    }
    if (!subjectCategoryId) {
      setPositionError('Choose a subject area.');
      return;
    }
    setCurrentStep(2);
  };

  if (submitSuccess) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 max-w-2xl mx-auto text-center shadow-sm">
        <div className="inline-flex p-4 bg-emerald-50 text-emerald-600 rounded-full mb-4">
          <CheckCircle2 className="w-12 h-12" />
        </div>
        <h2 className="text-2xl font-serif font-bold text-slate-900">
          Manuscript Successfully Submitted!
        </h2>
        <p className="text-sm text-slate-600 mt-2">
          Your manuscript has been formally transmitted to the Editorial Office for initial
          screening.
        </p>
        <div className="mt-6 p-4 bg-slate-50 rounded-xl border border-slate-200 inline-block font-mono text-base font-bold text-indigo-700">
          Paper Code: {submitSuccess}
        </div>
        <div className="mt-8 flex flex-col sm:flex-row justify-center gap-3">
          {paper && (
            <button
              type="button"
              onClick={() => navigate(`/author/papers/${paper.id}`)}
              className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-sm font-medium transition-colors"
            >
              View Submission
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/author')}
            className="px-6 py-2.5 border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-sm font-medium transition-colors"
          >
            Go to Author Dashboard
          </button>
        </div>
      </div>
    );
  }

  const categoryLabel = subjectCategories?.find((c) => c.id === subjectCategoryId)?.name;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div className="flex items-center justify-between">
          {STEPS.map((item) => {
            const Icon = item.icon;
            const isActive = currentStep === item.step;
            const isCompleted = currentStep > item.step;
            return (
              <div key={item.step} className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!paper && item.step > 1 && item.step !== currentStep}
                  onClick={() => {
                    if (paper || item.step === 1) setCurrentStep(item.step);
                  }}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    isActive
                      ? 'bg-indigo-600 text-white'
                      : isCompleted
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'text-slate-500 hover:text-slate-600 disabled:cursor-not-allowed'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>
                    Step {item.step}: {item.title}
                  </span>
                </button>
                {item.step < 4 && <div className="w-8 h-0.5 bg-slate-200 hidden md:block" />}
              </div>
            );
          })}
        </div>
      </div>

      {currentStep === 1 && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
          <h2 className="text-lg font-serif font-bold text-slate-900 mb-1">
            Step 1: Paper Position
          </h2>
          <p className="text-xs text-slate-500 mb-6">
            Choose the journal you are submitting to, and its subject area. A volume and issue are
            optional requests — the editors confirm the actual placement at publication time.
          </p>

          {positionError && (
            <div
              role="alert"
              className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700"
            >
              {positionError}
            </div>
          )}

          <div className="space-y-5">
            <div>
              <label
                htmlFor="position-journal"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
              >
                Journal *
              </label>
              {journalLocked ? (
                <p className="text-sm text-slate-700 py-2">
                  <strong>{paper?.journal?.name}</strong> (fixed once a draft exists)
                </p>
              ) : (
                <select
                  id="position-journal"
                  value={journalId}
                  onChange={(e) => handleJournalChange(e.target.value)}
                  disabled={journalsLoading}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                >
                  <option value="">Select a journal…</option>
                  {(journals ?? []).map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.name} ({j.shortName})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="position-volume"
                  className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
                >
                  Volume (optional)
                </label>
                <select
                  id="position-volume"
                  value={volumeFilter}
                  onChange={(e) => {
                    setVolumeFilter(e.target.value);
                    setIssueId('');
                  }}
                  disabled={!journalId}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none disabled:bg-slate-50"
                >
                  <option value="">No preference — editor decides</option>
                  {(volumes ?? []).map((v) => (
                    <option key={v.id} value={v.id}>
                      Volume {v.number} ({v.year}){v.title ? ` — ${v.title}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="position-issue"
                  className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
                >
                  Issue (optional)
                </label>
                <select
                  id="position-issue"
                  value={issueId}
                  onChange={(e) => setIssueId(e.target.value)}
                  disabled={!journalId}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none disabled:bg-slate-50"
                >
                  <option value="">No preference — editor decides</option>
                  {(issues ?? []).map((i) => (
                    <option key={i.id} value={i.id}>
                      Issue {i.number}
                      {i.isSpecialIssue && i.title
                        ? ` — Special: ${i.title}`
                        : i.title
                          ? ` — ${i.title}`
                          : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="position-category"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
              >
                Subject Area *
              </label>
              {noSubjectCategoriesYet ? (
                <p
                  role="alert"
                  className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800"
                >
                  This journal has no subject areas yet. Submission is not available until an editor
                  adds one — please choose a different journal or try again later.
                </p>
              ) : (
                <select
                  id="position-category"
                  value={subjectCategoryId}
                  onChange={(e) => setSubjectCategoryId(e.target.value)}
                  disabled={!journalId}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none disabled:bg-slate-50"
                >
                  <option value="">Select a subject area…</option>
                  {(subjectCategories ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={handlePositionContinue}
                disabled={noSubjectCategoriesYet}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Continue
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {currentStep === 2 && (
        <PaperDetailsStep
          paper={paper}
          heading="Step 2: Journal Details"
          description="Enter the primary title, abstract, and indexing keywords for your manuscript."
          onBack={() => setCurrentStep(1)}
          onSave={(fields) =>
            paper
              ? papersApi.updateDraft(paper.id, {
                  ...fields,
                  requestedIssueId: issueId || null,
                  subjectCategoryId,
                })
              : papersApi.createDraft({
                  ...fields,
                  journalId,
                  requestedIssueId: issueId || undefined,
                  subjectCategoryId,
                })
          }
          onSaved={(saved) => {
            setPaper(saved);
            setCurrentStep(3);
          }}
        />
      )}

      {currentStep === 3 && paper && (
        <AuthorsAndFilesStep
          paper={paper}
          onPaperChange={setPaper}
          onBack={() => setCurrentStep(2)}
          onNext={() => setCurrentStep(4)}
        />
      )}

      {currentStep === 4 && paper && (
        <ReviewSubmitStep
          paper={paper}
          categoryLabel={categoryLabel}
          onBack={() => setCurrentStep(3)}
          onSubmitted={setSubmitSuccess}
        />
      )}
    </div>
  );
};
