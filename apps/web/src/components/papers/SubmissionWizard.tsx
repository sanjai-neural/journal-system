import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  Plus,
  Send,
  Trash2,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import { DownloadButton } from '../ui/DownloadButton.js';
import { CreatePaperAuthorPayload, PaperDTO } from '@journal/shared-types';
import { toErrorMessage } from '../../utils/errors.js';
import { papersApi } from '../../services/papers.api.js';
import { conferencesPublicApi } from '../../services/conferences-public.api.js';
import { usePaperMutations, usePaperValidation } from '../../hooks/usePapers.js';
import { SubmissionChecklist } from './SubmissionChecklist.js';
import { formatDateTime } from '../../utils/format.js';

interface SubmissionWizardProps {
  initialPaper?: PaperDTO;
}

export const SubmissionWizard: React.FC<SubmissionWizardProps> = ({ initialPaper }) => {
  const navigate = useNavigate();
  const [currentStep, setCurrentStep] = useState<number>(initialPaper ? 2 : 1);
  const [paper, setPaper] = useState<PaperDTO | undefined>(initialPaper);

  // Step 1: Metadata Form State
  const [title, setTitle] = useState(initialPaper?.title || '');
  const [abstract, setAbstract] = useState(initialPaper?.abstract || '');
  const [subjectCategory, setSubjectCategory] = useState(
    initialPaper?.subjectCategory || 'Computer Science',
  );
  const [keywordInput, setKeywordInput] = useState('');
  const [keywords, setKeywords] = useState<string[]>(initialPaper?.keywords || []);
  // Journal vs conference (fixed once the draft exists — the server never lets this change after creation).
  const [searchParams] = useSearchParams();
  const [submissionTarget, setSubmissionTarget] = useState<'JOURNAL' | 'CONFERENCE'>(
    initialPaper?.submissionTarget ?? (searchParams.get('conference') ? 'CONFERENCE' : 'JOURNAL'),
  );
  const [conferenceSlug, setConferenceSlug] = useState(
    initialPaper?.conference?.slug ?? searchParams.get('conference') ?? '',
  );
  const [trackId, setTrackId] = useState(initialPaper?.track?.id ?? '');
  const isConference = submissionTarget === 'CONFERENCE';
  const targetLocked = Boolean(paper);

  const { data: openConferences } = useQuery({
    queryKey: ['public', 'conferences', 'open'],
    queryFn: () => conferencesPublicApi.list({ openOnly: true }),
    enabled: !targetLocked && isConference,
  });
  const { data: selectedConference } = useQuery({
    queryKey: ['public', 'conference', conferenceSlug],
    queryFn: () => conferencesPublicApi.get(conferenceSlug),
    enabled: Boolean(conferenceSlug),
  });

  // Step 2: Co-Author Form State
  const [authorForm, setAuthorForm] = useState<CreatePaperAuthorPayload>({
    firstName: '',
    lastName: '',
    email: '',
    affiliation: '',
    country: '',
    orcid: '',
    isCorresponding: false,
    authorOrder: 1,
  });
  const [showAuthorModal, setShowAuthorModal] = useState(false);

  // Step 3: File Upload State
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedBlindedFile, setSelectedBlindedFile] = useState<File | null>(null);
  const [blindedConfirmed, setBlindedConfirmed] = useState(false);
  const [changeSummary, setChangeSummary] = useState('');
  const [uploadProgress, setUploadProgress] = useState(false);
  const [selectedSupplementaryFile, setSelectedSupplementaryFile] = useState<File | null>(null);
  const [supplementaryUploading, setSupplementaryUploading] = useState(false);
  const [supplementaryUploaded, setSupplementaryUploaded] = useState<string | null>(null);

  // Validation & Error states
  const [stepError, setStepError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const {
    createDraft,
    updateDraft,
    addAuthor,
    removeAuthor,
    setCorrespondingAuthor,
    uploadManuscript,
    submitPaper,
  } = usePaperMutations(paper?.id);

  const {
    data: validationResult,
    isLoading: validationLoading,
    refetch: refetchValidation,
  } = usePaperValidation(paper?.id || '');

  // Always show a fresh checklist when the author lands on the final step.
  useEffect(() => {
    if (currentStep === 4 && paper?.id) void refetchValidation();
  }, [currentStep, paper?.id, refetchValidation]);

  const subjectCategories = [
    'Computer Science',
    'Quantum Computing',
    'Artificial Intelligence',
    'Computational Biology',
    'Information Systems',
    'Cybersecurity',
    'Software Engineering',
    'Data Science & Analytics',
  ];

  // ==================== Step 1: Create or Update Draft ====================
  const handleSaveMetadata = async (e: React.FormEvent) => {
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
    if (isConference && (!conferenceSlug || !trackId)) {
      setStepError('Choose a conference and a track.');
      return;
    }

    try {
      setIsSubmitting(true);
      if (!paper) {
        const created = await createDraft.mutateAsync({
          title: title.trim(),
          abstract: abstract.trim(),
          keywords,
          ...(isConference
            ? { submissionTarget: 'CONFERENCE' as const, conferenceSlug, trackId }
            : { subjectCategory }),
        });
        setPaper(created);
        setCurrentStep(2);
      } else {
        const updated = await updateDraft.mutateAsync({
          title: title.trim(),
          abstract: abstract.trim(),
          ...(isConference ? {} : { subjectCategory }),
          keywords,
        });
        setPaper(updated);
        setCurrentStep(2);
      }
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to save manuscript metadata.'));
    } finally {
      setIsSubmitting(false);
    }
  };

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

  // ==================== Step 2: Co-Authors ====================
  const handleAddAuthorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paper) return;
    setStepError(null);

    try {
      setIsSubmitting(true);
      // A blank optional ORCID means "none" — send null rather than an empty string.
      await addAuthor.mutateAsync({ ...authorForm, orcid: authorForm.orcid?.trim() || null });
      const refreshed = await papersApi.getPaper(paper.id);
      setPaper(refreshed);
      setShowAuthorModal(false);
      setAuthorForm({
        firstName: '',
        lastName: '',
        email: '',
        affiliation: '',
        country: '',
        orcid: '',
        isCorresponding: false,
        authorOrder: (refreshed.authors?.length || 0) + 1,
      });
      refetchValidation();
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to add co-author.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRemoveAuthor = async (authorId: string) => {
    if (!paper) return;
    try {
      await removeAuthor.mutateAsync(authorId);
      const refreshed = await papersApi.getPaper(paper.id);
      setPaper(refreshed);
      refetchValidation();
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to remove co-author.'));
    }
  };

  const handleSetCorresponding = async (authorId: string) => {
    if (!paper) return;
    try {
      await setCorrespondingAuthor.mutateAsync(authorId);
      const refreshed = await papersApi.getPaper(paper.id);
      setPaper(refreshed);
      refetchValidation();
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to set corresponding author.'));
    }
  };

  // ==================== Step 3: File Upload ====================
  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paper || !selectedFile || !selectedBlindedFile) {
      setStepError('Please select both the original manuscript and the blinded manuscript.');
      return;
    }
    if (!blindedConfirmed) {
      setStepError(
        'Please confirm that the blinded document has been prepared for anonymous review.',
      );
      return;
    }

    setStepError(null);
    setUploadProgress(true);

    try {
      await uploadManuscript.mutateAsync({
        file: selectedFile,
        blindedFile: selectedBlindedFile,
        blindedConfirmed: true,
        changeSummary: changeSummary.trim() || undefined,
      });
      const refreshed = await papersApi.getPaper(paper.id);
      setPaper(refreshed);
      setSelectedFile(null);
      setSelectedBlindedFile(null);
      setBlindedConfirmed(false);
      setChangeSummary('');
      refetchValidation();
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to upload manuscript files.'));
    } finally {
      setUploadProgress(false);
    }
  };

  const handleUploadSupplementary = async () => {
    if (!paper || !selectedSupplementaryFile) return;
    setStepError(null);
    setSupplementaryUploading(true);
    try {
      const result = await papersApi.uploadSupplementary(paper.id, selectedSupplementaryFile);
      setSupplementaryUploaded(result.fileName);
      setSelectedSupplementaryFile(null);
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to upload the supplementary file.'));
    } finally {
      setSupplementaryUploading(false);
    }
  };

  // ==================== Step 4: Submit ====================
  const handleFinalSubmit = async () => {
    if (!paper) return;
    setStepError(null);
    setIsSubmitting(true);

    try {
      const res = await submitPaper.mutateAsync(paper.id);
      setSubmitSuccess(res.paperCode);
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Submission failed. Please check validation blockers.'));
    } finally {
      setIsSubmitting(false);
    }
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
      {/* Wizard Step Navigation */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div className="flex items-center justify-between">
          {[
            { step: 1, title: 'Details', icon: FileText },
            { step: 2, title: 'Authors', icon: Users },
            { step: 3, title: 'Manuscript File', icon: Upload },
            { step: 4, title: 'Review & Submit', icon: Send },
          ].map((item) => {
            const Icon = item.icon;
            const isActive = currentStep === item.step;
            const isCompleted = currentStep > item.step;
            return (
              <div key={item.step} className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!paper && item.step > 1}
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

      {stepError && (
        <div
          role="alert"
          className="p-4 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-3 text-sm text-rose-700"
        >
          <AlertCircle className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
          <span>{stepError}</span>
        </div>
      )}

      {/* STEP 1: Metadata Form */}
      {currentStep === 1 && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
          <h2 className="text-lg font-serif font-bold text-slate-900 mb-1">
            Step 1: Manuscript Metadata
          </h2>
          <p className="text-xs text-slate-500 mb-6">
            Enter the primary title, abstract, subject classification, and indexing keywords for
            your manuscript.
          </p>

          <form onSubmit={handleSaveMetadata} className="space-y-5">
            <fieldset className="rounded-lg border border-slate-200 p-4">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-700">
                Submitting to
              </legend>
              {targetLocked ? (
                <p className="text-sm text-slate-700">
                  {isConference ? (
                    <>
                      Conference:{' '}
                      <strong>{selectedConference?.name ?? initialPaper?.conference?.name}</strong>
                      {initialPaper?.track ? ` — ${initialPaper.track.name}` : null}
                    </>
                  ) : (
                    'The journal (fixed once a draft exists)'
                  )}
                </p>
              ) : (
                <div className="flex gap-4 text-sm">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="radio"
                      name="submissionTarget"
                      checked={!isConference}
                      onChange={() => setSubmissionTarget('JOURNAL')}
                    />
                    The journal
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="radio"
                      name="submissionTarget"
                      checked={isConference}
                      onChange={() => setSubmissionTarget('CONFERENCE')}
                    />
                    A conference
                  </label>
                </div>
              )}

              {isConference && !targetLocked ? (
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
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
              ) : null}
            </fieldset>

            <div>
              <label
                htmlFor="submissionwizard-field-1"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
              >
                Manuscript Title *
              </label>
              <input
                id="submissionwizard-field-1"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Advances in Quantum Error Correction via Topological Qubits"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
              />
              <span className="text-[11px] text-slate-500 mt-1 block">
                Minimum 10 characters ({title.length} characters)
              </span>
            </div>

            {!isConference ? (
              <div>
                <label
                  htmlFor="submissionwizard-field-2"
                  className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
                >
                  Subject Category *
                </label>
                <select
                  id="submissionwizard-field-2"
                  value={subjectCategory}
                  onChange={(e) => setSubjectCategory(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                >
                  {subjectCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div>
              <label
                htmlFor="submissionwizard-field-3"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
              >
                Abstract *
              </label>
              <textarea
                id="submissionwizard-field-3"
                required
                rows={6}
                value={abstract}
                onChange={(e) => setAbstract(e.target.value)}
                placeholder="Provide a comprehensive summary of the research background, methodology, results, and scientific contribution..."
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              />
              <span className="text-[11px] text-slate-500 mt-1 block">
                Minimum 50 characters ({abstract.length} characters)
              </span>
            </div>

            <div>
              <label
                htmlFor="submissionwizard-field-4"
                className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1"
              >
                Keywords *
              </label>
              <div className="flex gap-2 mb-2">
                <input
                  id="submissionwizard-field-4"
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

            <div className="pt-4 border-t border-slate-100 flex justify-end">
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
      )}

      {/* STEP 2: Co-Authors Form */}
      {currentStep === 2 && paper && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-6">
          <div className="flex justify-between items-center">
            <div>
              <h2 className="text-lg font-serif font-bold text-slate-900">
                Step 2: Author Roster & Ordering
              </h2>
              <p className="text-xs text-slate-500">
                Manage all contributing authors in contributor order. Exactly one author must be
                designated as the Corresponding Author.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAuthorForm({
                  firstName: '',
                  lastName: '',
                  email: '',
                  affiliation: '',
                  country: '',
                  orcid: '',
                  isCorresponding: !paper.authors || paper.authors.length === 0,
                  authorOrder: (paper.authors?.length || 0) + 1,
                });
                setShowAuthorModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold rounded-lg transition-colors border border-indigo-200"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Author
            </button>
          </div>

          {/* Author List */}
          <div className="space-y-3">
            {(!paper.authors || paper.authors.length === 0) && (
              <div className="p-8 text-center border-2 border-dashed border-slate-200 rounded-xl">
                <Users className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-700">No authors added yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Click "Add Author" above to add yourself and any co-authors to the roster.
                </p>
              </div>
            )}

            {paper.authors?.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between p-4 border border-slate-200 rounded-xl hover:border-slate-300 transition-colors bg-white shadow-xs"
              >
                <div className="flex items-center gap-3">
                  <div className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 font-bold flex items-center justify-center text-xs">
                    {a.authorOrder}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">
                        {a.firstName} {a.lastName}
                      </span>
                      {a.isCorresponding && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <UserCheck className="w-3 h-3" />
                          Corresponding
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {a.email} &bull; {a.affiliation}, {a.country}
                      {a.orcid && (
                        <span className="ml-2 font-mono text-[10px]">ORCID: {a.orcid}</span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {!a.isCorresponding && (
                    <button
                      type="button"
                      onClick={() => handleSetCorresponding(a.id)}
                      className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-indigo-600 border border-slate-200 rounded-md hover:border-indigo-300 transition-colors"
                    >
                      Make Corresponding
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleRemoveAuthor(a.id)}
                    className="p-1.5 text-slate-500 hover:text-rose-600 rounded-md hover:bg-rose-50 transition-colors"
                    title="Remove author"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="pt-4 border-t border-slate-100 flex justify-between">
            <button
              type="button"
              onClick={() => setCurrentStep(1)}
              className="inline-flex items-center gap-2 px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Details
            </button>
            <button
              type="button"
              onClick={() => setCurrentStep(3)}
              disabled={!paper.authors || paper.authors.length === 0}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50"
            >
              Continue to Manuscript Upload
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 3: Manuscript Upload */}
      {currentStep === 3 && paper && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-6">
          <div>
            <h2 className="text-lg font-serif font-bold text-slate-900">
              Step 3: Upload Manuscript Documents
            </h2>
            <p className="text-xs text-slate-500">
              To support rigorous double-blind peer review, upload both your complete original
              manuscript and an anonymized (blinded) version. Accepted formats are PDF (.pdf) or
              Microsoft Word (.docx), up to 25 MB each.
            </p>
          </div>

          {/* Current Versions */}
          {paper.versions && paper.versions.length > 0 && (
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 mb-2">
                Currently Uploaded Version
              </h3>
              {paper.versions.map((v) => (
                <div key={v.id} className="flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-indigo-600" />
                    <span className="font-bold text-slate-900">Version {v.versionNumber}</span>
                    <span className="text-slate-500">
                      ({(Number(v.fileSizeBytes) / (1024 * 1024)).toFixed(2)} MB)
                    </span>
                  </div>
                  <DownloadButton
                    label="Download Artifact"
                    variant="ghost"
                    fetchFile={() => papersApi.downloadVersion(paper.id, v.id)}
                  />
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleUploadFile} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Primary Manuscript */}
              <div className="border-2 border-dashed border-slate-300 rounded-xl p-6 text-center hover:border-indigo-400 transition-colors">
                <Upload className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                <h4 className="text-xs font-bold text-slate-800 mb-1">Original Manuscript *</h4>
                <p className="text-[11px] text-slate-500 mb-3">
                  Complete version containing all author names, affiliations, and acknowledgements.
                </p>
                <input
                  type="file"
                  accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      setSelectedFile(e.target.files[0]);
                    }
                  }}
                  className="hidden"
                  id="manuscript-file-picker"
                />
                <label
                  htmlFor="manuscript-file-picker"
                  className="inline-block px-3 py-1.5 bg-indigo-50 text-indigo-700 text-xs font-semibold rounded-lg cursor-pointer hover:bg-indigo-100 transition-colors border border-indigo-200"
                >
                  {selectedFile ? 'Change File' : 'Select Original File'}
                </label>

                {selectedFile && (
                  <div className="mt-2 text-xs text-slate-700 font-medium truncate">
                    <span className="font-mono text-indigo-600">{selectedFile.name}</span> (
                    {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)
                  </div>
                )}
              </div>

              {/* Blinded Manuscript */}
              <div className="border-2 border-dashed border-slate-300 rounded-xl p-6 text-center hover:border-indigo-400 transition-colors">
                <Upload className="w-8 h-8 text-slate-500 mx-auto mb-2" />
                <h4 className="text-xs font-bold text-slate-800 mb-1">Blinded Manuscript *</h4>
                <p className="text-[11px] text-slate-500 mb-3">
                  Anonymized copy with all identifying author and institution details removed.
                </p>
                <input
                  type="file"
                  accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      setSelectedBlindedFile(e.target.files[0]);
                    }
                  }}
                  className="hidden"
                  id="blinded-manuscript-file-picker"
                />
                <label
                  htmlFor="blinded-manuscript-file-picker"
                  className="inline-block px-3 py-1.5 bg-indigo-50 text-indigo-700 text-xs font-semibold rounded-lg cursor-pointer hover:bg-indigo-100 transition-colors border border-indigo-200"
                >
                  {selectedBlindedFile ? 'Change File' : 'Select Blinded File'}
                </label>

                {selectedBlindedFile && (
                  <div className="mt-2 text-xs text-slate-700 font-medium truncate">
                    <span className="font-mono text-indigo-600">{selectedBlindedFile.name}</span> (
                    {(selectedBlindedFile.size / (1024 * 1024)).toFixed(2)} MB)
                  </div>
                )}
              </div>
            </div>

            {/* Double-Blind Peer Review Compliance */}
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
              <h4 className="text-xs font-bold text-amber-900">
                Double-Blind Peer Review Instructions
              </h4>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                The blinded manuscript must <strong>NOT</strong> contain author names, affiliations,
                institutions, funding acknowledgements, or metadata that reveals author identity.
                This file is delivered exclusively to peer reviewers.
              </p>
              <label className="flex items-start gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={blindedConfirmed}
                  onChange={(e) => setBlindedConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-xs text-amber-900 font-medium">
                  I confirm that the blinded document has been prepared for anonymous review.
                </span>
              </label>
            </div>

            <div className="flex justify-between items-center pt-2">
              <span className="text-xs text-slate-500">Max file size: 25 MB per document</span>
              <button
                type="submit"
                disabled={
                  !selectedFile || !selectedBlindedFile || !blindedConfirmed || uploadProgress
                }
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg disabled:opacity-50"
              >
                {uploadProgress ? 'Uploading...' : 'Upload & Save Version'}
              </button>
            </div>
          </form>

          <div className="border-t border-slate-100 pt-4 space-y-2">
            <h4 className="text-xs font-bold text-slate-800">Supplementary file (optional)</h4>
            <p className="text-[11px] text-slate-500">
              A dataset, appendix or extra figures as a single PDF or ZIP, up to 10 MB. It is never
              shown to evaluators; only you and the editors can download it.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                accept=".pdf,.zip,application/pdf,application/zip"
                onChange={(e) => setSelectedSupplementaryFile(e.target.files?.[0] ?? null)}
                className="hidden"
                id="supplementary-file-picker"
              />
              <label
                htmlFor="supplementary-file-picker"
                className="inline-block px-3 py-1.5 bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer hover:bg-slate-200 transition-colors border border-slate-200"
              >
                {selectedSupplementaryFile ? 'Change file' : 'Choose file'}
              </label>
              {selectedSupplementaryFile ? (
                <span className="text-xs text-slate-700 font-mono">
                  {selectedSupplementaryFile.name}
                </span>
              ) : null}
              <button
                type="button"
                onClick={handleUploadSupplementary}
                disabled={!selectedSupplementaryFile || supplementaryUploading}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg disabled:opacity-50"
              >
                {supplementaryUploading ? 'Uploading…' : 'Upload'}
              </button>
            </div>
            {supplementaryUploaded ? (
              <p role="status" className="text-xs text-emerald-700">
                Uploaded: {supplementaryUploaded}
              </p>
            ) : null}
          </div>

          <div className="pt-4 border-t border-slate-100 flex justify-between">
            <button
              type="button"
              onClick={() => setCurrentStep(2)}
              className="inline-flex items-center gap-2 px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Authors
            </button>
            <button
              type="button"
              onClick={() => {
                refetchValidation();
                setCurrentStep(4);
              }}
              disabled={!paper.versions || paper.versions.length === 0}
              className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50"
            >
              Continue to Final Review
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 4: Validation & Final Submit */}
      {currentStep === 4 && paper && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-6">
          <div>
            <h2 className="text-lg font-serif font-bold text-slate-900">
              Step 4: Submission Validation & Final Review
            </h2>
            <p className="text-xs text-slate-500">
              Review all submission prerequisites. Once confirmed, the manuscript will be formally
              locked and transitioned to editorial screening.
            </p>
          </div>

          <SubmissionChecklist
            result={validationResult}
            loading={validationLoading}
            onFix={(step) => setCurrentStep(step)}
          />

          {/* Submission Summary Card */}
          <div className="p-4 border border-slate-200 rounded-xl space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Draft Code:</span>
              <span className="font-mono font-bold text-indigo-600">{paper.paperCode}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Title:</span>
              <span className="font-medium text-slate-900 text-right max-w-md">{paper.title}</span>
            </div>
            {paper.submissionTarget === 'CONFERENCE' ? (
              <div className="flex justify-between">
                <span className="text-slate-500">Conference:</span>
                <span className="font-medium text-slate-800">
                  {paper.conference?.name}
                  {paper.track ? ` — ${paper.track.name}` : ''}
                </span>
              </div>
            ) : (
              <div className="flex justify-between">
                <span className="text-slate-500">Category:</span>
                <span className="font-medium text-slate-800">{paper.subjectCategory}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-slate-500">Authors:</span>
              <span className="font-medium text-slate-800">
                {paper.authors?.map((a) => `${a.firstName} ${a.lastName}`).join(', ')}
              </span>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 flex justify-between items-center">
            <button
              type="button"
              onClick={() => setCurrentStep(3)}
              className="inline-flex items-center gap-2 px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm hover:bg-slate-50 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Files
            </button>
            <button
              type="button"
              onClick={handleFinalSubmit}
              disabled={isSubmitting || !validationResult?.isReadyToSubmit}
              className="inline-flex items-center gap-2 px-8 py-3 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg shadow-md transition-colors disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              {isSubmitting ? 'Submitting Manuscript...' : 'Confirm & Submit Manuscript'}
            </button>
          </div>
        </div>
      )}

      {/* Add Author Modal */}
      {showAuthorModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 max-w-md w-full shadow-xl">
            <h3 className="text-base font-serif font-bold text-slate-900 mb-3">Add Co-Author</h3>
            <form onSubmit={handleAddAuthorSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="submissionwizard-field-5"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    First Name *
                  </label>
                  <input
                    id="submissionwizard-field-5"
                    type="text"
                    required
                    value={authorForm.firstName}
                    onChange={(e) => setAuthorForm({ ...authorForm, firstName: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="submissionwizard-field-6"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Last Name *
                  </label>
                  <input
                    id="submissionwizard-field-6"
                    type="text"
                    required
                    value={authorForm.lastName}
                    onChange={(e) => setAuthorForm({ ...authorForm, lastName: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="submissionwizard-field-7"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Email Address *
                </label>
                <input
                  id="submissionwizard-field-7"
                  type="email"
                  required
                  value={authorForm.email}
                  onChange={(e) => setAuthorForm({ ...authorForm, email: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label
                  htmlFor="submissionwizard-field-8"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Affiliation / University *
                </label>
                <input
                  id="submissionwizard-field-8"
                  type="text"
                  required
                  value={authorForm.affiliation}
                  onChange={(e) => setAuthorForm({ ...authorForm, affiliation: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="submissionwizard-field-9"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Country *
                  </label>
                  <input
                    id="submissionwizard-field-9"
                    type="text"
                    required
                    value={authorForm.country}
                    onChange={(e) => setAuthorForm({ ...authorForm, country: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="submissionwizard-field-10"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    ORCID (Optional)
                  </label>
                  <input
                    id="submissionwizard-field-10"
                    type="text"
                    placeholder="0000-0002-1825-0097"
                    value={authorForm.orcid || ''}
                    onChange={(e) => setAuthorForm({ ...authorForm, orcid: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="modal-corresponding"
                  checked={authorForm.isCorresponding}
                  onChange={(e) =>
                    setAuthorForm({ ...authorForm, isCorresponding: e.target.checked })
                  }
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <label htmlFor="modal-corresponding" className="text-xs text-slate-700 font-medium">
                  Designate as Corresponding Author
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAuthorModal(false)}
                  className="px-3 py-1.5 border border-slate-200 text-slate-600 text-xs rounded hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium rounded"
                >
                  Save Author
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
