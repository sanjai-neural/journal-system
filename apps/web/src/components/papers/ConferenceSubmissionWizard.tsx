import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, FileText, Send, Users } from 'lucide-react';
import { PaperDTO } from '@journal/shared-types';
import { papersApi } from '../../services/papers.api.js';
import { conferencesPublicApi } from '../../services/conferences-public.api.js';
import { formatDateTime } from '../../utils/format.js';
import { PaperDetailsStep } from './submission-steps/PaperDetailsStep.js';
import { AuthorsAndFilesStep } from './submission-steps/AuthorsAndFilesStep.js';
import { ReviewSubmitStep } from './submission-steps/ReviewSubmitStep.js';

interface ConferenceSubmissionWizardProps {
  initialPaper?: PaperDTO;
}

const STEPS = [
  { step: 1, title: 'Conference & Track', icon: FileText },
  { step: 2, title: 'Paper Details', icon: FileText },
  { step: 3, title: 'Authors & Files', icon: Users },
  { step: 4, title: 'Review & Submit', icon: Send },
] as const;

/**
 * "Submit to a conference" (design §4.1): conference + track (open calls only), then the shared
 * details/authors-files/review steps. No volume/issue/subject-area here — those are journal-only.
 */
export const ConferenceSubmissionWizard: React.FC<ConferenceSubmissionWizardProps> = ({
  initialPaper,
}) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [currentStep, setCurrentStep] = useState<number>(initialPaper ? 2 : 1);
  const [paper, setPaper] = useState<PaperDTO | undefined>(initialPaper);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const [conferenceSlug, setConferenceSlug] = useState(
    initialPaper?.conference?.slug ?? searchParams.get('conference') ?? '',
  );
  const [trackId, setTrackId] = useState(initialPaper?.track?.id ?? '');
  const [positionError, setPositionError] = useState<string | null>(null);
  const conferenceLocked = Boolean(paper);

  const { data: openConferences } = useQuery({
    queryKey: ['public', 'conferences', 'open'],
    queryFn: () => conferencesPublicApi.list({ openOnly: true }),
    enabled: !conferenceLocked,
  });
  const { data: selectedConference } = useQuery({
    queryKey: ['public', 'conference', conferenceSlug],
    queryFn: () => conferencesPublicApi.get(conferenceSlug),
    enabled: Boolean(conferenceSlug),
  });

  const handlePositionContinue = () => {
    setPositionError(null);
    if (!conferenceSlug || !trackId) {
      setPositionError('Choose a conference and a track.');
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
            Step 1: Conference & Track
          </h2>
          <p className="text-xs text-slate-500 mb-6">
            Choose the conference and track you are submitting to. Only conferences currently open
            for submission are listed.
          </p>

          {positionError && (
            <div
              role="alert"
              className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700"
            >
              {positionError}
            </div>
          )}

          {conferenceLocked ? (
            <p className="text-sm text-slate-700 py-2">
              Conference:{' '}
              <strong>{selectedConference?.name ?? initialPaper?.conference?.name}</strong>
              {initialPaper?.track ? ` — ${initialPaper.track.name}` : null} (fixed once a draft
              exists)
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="conference-picker"
                  className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-700"
                >
                  Conference *
                </label>
                <select
                  id="conference-picker"
                  value={conferenceSlug}
                  onChange={(e) => {
                    setConferenceSlug(e.target.value);
                    setTrackId('');
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">Select a conference…</option>
                  {(openConferences ?? []).map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.name} ({c.acronym} {c.editionYear})
                    </option>
                  ))}
                </select>
                {openConferences && openConferences.length === 0 ? (
                  <p className="mt-1 text-[11px] text-amber-700">
                    No conference is currently open for submission.
                  </p>
                ) : null}
              </div>
              <div>
                <label
                  htmlFor="track-picker"
                  className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-700"
                >
                  Track *
                </label>
                <select
                  id="track-picker"
                  value={trackId}
                  onChange={(e) => setTrackId(e.target.value)}
                  disabled={!selectedConference}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-50"
                >
                  <option value="">Select a track…</option>
                  {(selectedConference?.tracks ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              {selectedConference ? (
                <p className="text-[11px] text-slate-600 sm:col-span-2">
                  Submission deadline: {formatDateTime(selectedConference.submissionDeadline)} (
                  {selectedConference.timezone})
                  {!selectedConference.isOpenForSubmission ? (
                    <span className="ml-2 font-semibold text-rose-700">
                      This conference is not currently open for submission.
                    </span>
                  ) : null}
                </p>
              ) : null}
            </div>
          )}

          <div className="pt-6 border-t border-slate-100 flex justify-end">
            <button
              type="button"
              onClick={handlePositionContinue}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors"
            >
              Continue
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {currentStep === 2 && (
        <PaperDetailsStep
          paper={paper}
          heading="Step 2: Paper Details"
          description="Enter the primary title, abstract, and indexing keywords for your manuscript."
          onBack={() => setCurrentStep(1)}
          onSave={(fields) =>
            paper
              ? papersApi.updateDraft(paper.id, fields)
              : papersApi.createDraft({
                  ...fields,
                  submissionTarget: 'CONFERENCE',
                  conferenceSlug,
                  trackId,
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
          onBack={() => setCurrentStep(3)}
          onSubmitted={setSubmitSuccess}
        />
      )}
    </div>
  );
};
