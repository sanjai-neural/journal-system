import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  FileText,
  Plus,
  Trash2,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import { CreatePaperAuthorPayload, PaperDTO } from '@journal/shared-types';
import { DownloadButton } from '../../ui/DownloadButton.js';
import { toErrorMessage } from '../../../utils/errors.js';
import { papersApi } from '../../../services/papers.api.js';
import { usePaperMutations } from '../../../hooks/usePapers.js';

interface AuthorsAndFilesStepProps {
  paper: PaperDTO;
  onPaperChange: (paper: PaperDTO) => void;
  onBack: () => void;
  onNext: () => void;
}

/**
 * Shared "Authors and files" step for both submission wizards (design §4.1/§10's JOURNAL and CONFERENCE
 * step 3) — the co-author roster and the original/blinded/supplementary manuscript uploads, reused
 * unchanged by both targets.
 */
export const AuthorsAndFilesStep: React.FC<AuthorsAndFilesStepProps> = ({
  paper,
  onPaperChange,
  onBack,
  onNext,
}) => {
  const { addAuthor, removeAuthor, setCorrespondingAuthor, uploadManuscript } = usePaperMutations(
    paper.id,
  );

  const [authorForm, setAuthorForm] = useState<CreatePaperAuthorPayload>({
    firstName: '',
    lastName: '',
    email: '',
    affiliation: '',
    country: '',
    orcid: '',
    isCorresponding: !paper.authors || paper.authors.length === 0,
    authorOrder: (paper.authors?.length || 0) + 1,
  });
  const [showAuthorModal, setShowAuthorModal] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedBlindedFile, setSelectedBlindedFile] = useState<File | null>(null);
  const [blindedConfirmed, setBlindedConfirmed] = useState(false);
  const [changeSummary, setChangeSummary] = useState('');
  const [uploadProgress, setUploadProgress] = useState(false);
  const [selectedSupplementaryFile, setSelectedSupplementaryFile] = useState<File | null>(null);
  const [supplementaryUploading, setSupplementaryUploading] = useState(false);
  const [supplementaryUploaded, setSupplementaryUploaded] = useState<string | null>(null);

  const [stepError, setStepError] = useState<string | null>(null);

  const handleAddAuthorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStepError(null);
    try {
      await addAuthor.mutateAsync({ ...authorForm, orcid: authorForm.orcid?.trim() || null });
      const refreshed = await papersApi.getPaper(paper.id);
      onPaperChange(refreshed);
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
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to add co-author.'));
    }
  };

  const handleRemoveAuthor = async (authorId: string) => {
    try {
      await removeAuthor.mutateAsync(authorId);
      onPaperChange(await papersApi.getPaper(paper.id));
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to remove co-author.'));
    }
  };

  const handleSetCorresponding = async (authorId: string) => {
    try {
      await setCorrespondingAuthor.mutateAsync(authorId);
      onPaperChange(await papersApi.getPaper(paper.id));
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to set corresponding author.'));
    }
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !selectedBlindedFile) {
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
      onPaperChange(await papersApi.getPaper(paper.id));
      setSelectedFile(null);
      setSelectedBlindedFile(null);
      setBlindedConfirmed(false);
      setChangeSummary('');
    } catch (err: unknown) {
      setStepError(toErrorMessage(err, 'Failed to upload manuscript files.'));
    } finally {
      setUploadProgress(false);
    }
  };

  const handleUploadSupplementary = async () => {
    if (!selectedSupplementaryFile) return;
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

  return (
    <div className="space-y-6">
      {stepError && (
        <div
          role="alert"
          className="p-4 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-3 text-sm text-rose-700"
        >
          <AlertCircle className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
          <span>{stepError}</span>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-6">
        <div className="flex justify-between items-center">
          <div>
            <h2 className="text-lg font-serif font-bold text-slate-900">
              Author Roster & Ordering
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
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm space-y-6">
        <div>
          <h2 className="text-lg font-serif font-bold text-slate-900">
            Upload Manuscript Documents
          </h2>
          <p className="text-xs text-slate-500">
            To support rigorous double-blind peer review, upload both your complete original
            manuscript and an anonymized (blinded) version. Accepted formats are PDF (.pdf) or
            Microsoft Word (.docx), up to 25 MB each.
          </p>
        </div>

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
                  if (e.target.files && e.target.files[0]) setSelectedFile(e.target.files[0]);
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
                  if (e.target.files && e.target.files[0])
                    setSelectedBlindedFile(e.target.files[0]);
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

          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2">
            <h4 className="text-xs font-bold text-amber-900">
              Double-Blind Peer Review Instructions
            </h4>
            <p className="text-[11px] text-amber-800 leading-relaxed">
              The blinded manuscript must <strong>NOT</strong> contain author names, affiliations,
              institutions, funding acknowledgements, or metadata that reveals author identity. This
              file is delivered exclusively to peer reviewers.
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
      </div>

      <div className="flex justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-sm hover:bg-slate-50 transition-colors bg-white"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Details
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={
            !paper.authors ||
            paper.authors.length === 0 ||
            !paper.versions ||
            paper.versions.length === 0
          }
          className="inline-flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg shadow-sm transition-colors disabled:opacity-50"
        >
          Continue to Final Review
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {showAuthorModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 max-w-md w-full shadow-xl">
            <h3 className="text-base font-serif font-bold text-slate-900 mb-3">Add Co-Author</h3>
            <form onSubmit={handleAddAuthorSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="aaf-first-name"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    First Name *
                  </label>
                  <input
                    id="aaf-first-name"
                    type="text"
                    required
                    value={authorForm.firstName}
                    onChange={(e) => setAuthorForm({ ...authorForm, firstName: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="aaf-last-name"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Last Name *
                  </label>
                  <input
                    id="aaf-last-name"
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
                  htmlFor="aaf-email"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Email Address *
                </label>
                <input
                  id="aaf-email"
                  type="email"
                  required
                  value={authorForm.email}
                  onChange={(e) => setAuthorForm({ ...authorForm, email: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label
                  htmlFor="aaf-affiliation"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Affiliation / University *
                </label>
                <input
                  id="aaf-affiliation"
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
                    htmlFor="aaf-country"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Country *
                  </label>
                  <input
                    id="aaf-country"
                    type="text"
                    required
                    value={authorForm.country}
                    onChange={(e) => setAuthorForm({ ...authorForm, country: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="aaf-orcid"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    ORCID (Optional)
                  </label>
                  <input
                    id="aaf-orcid"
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
                  id="aaf-corresponding"
                  checked={authorForm.isCorresponding}
                  onChange={(e) =>
                    setAuthorForm({ ...authorForm, isCorresponding: e.target.checked })
                  }
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <label htmlFor="aaf-corresponding" className="text-xs text-slate-700 font-medium">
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
