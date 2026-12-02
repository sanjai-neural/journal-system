import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, BookOpen } from 'lucide-react';
import { JournalSubmissionWizard } from '../../components/papers/JournalSubmissionWizard.js';

/** "Submit to a journal" entry point (design §4.1): /author/submit/journal. */
export const NewJournalSubmissionPage: React.FC = () => {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
        <Link
          to="/author"
          className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
          aria-label="Back to dashboard"
          title="Back to Dashboard"
        >
          <ArrowLeft className="w-5 h-5" aria-hidden="true" />
        </Link>
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-indigo-600" />
            <h1 className="text-xl font-serif font-bold text-slate-900">New Journal Submission</h1>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Choose a journal and, optionally, a volume or issue to request, then register your
            manuscript metadata, author roster, and document files.
          </p>
        </div>
      </div>

      <JournalSubmissionWizard />
    </div>
  );
};
