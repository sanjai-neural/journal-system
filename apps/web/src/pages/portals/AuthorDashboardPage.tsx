import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.js';
import {
  Clock,
  FilePlus,
  FileText,
  Layers,
  ArrowRight,
  AlertTriangle,
  Loader2,
  Users,
} from 'lucide-react';
import { useAuthorDashboardMetrics, useAuthorPapers } from '../../hooks/usePapers.js';
import { PaperCard } from '../../components/papers/PaperCard.js';

export const AuthorDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const { data: metrics, isLoading: metricsLoading } = useAuthorDashboardMetrics();
  const { data: recentPapers, isLoading: papersLoading } = useAuthorPapers({
    page: 1,
    pageSize: 5,
  });

  return (
    <div className="space-y-8">
      {/* Top Banner / Welcome */}
      <div className="bg-white rounded-xl p-6 shadow-sm border border-slate-200 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded text-xs font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
              AUTHOR PORTAL
            </span>
            <span className="text-xs text-slate-500 font-mono">
              ORCID: {user?.orcid || 'Not provided'}
            </span>
          </div>
          <h1 className="text-2xl font-serif font-bold text-slate-900 mt-1">
            Welcome, {user?.salutation || ''} {user?.firstName} {user?.lastName}
          </h1>
          <p className="text-xs text-slate-500">
            {user?.affiliation || 'Affiliation Pending'} &bull; {user?.department || 'Department'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link
            to="/author/profile"
            className="px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg transition-colors"
          >
            Edit Profile
          </Link>
          <button
            type="button"
            onClick={() => navigate('/author/submit/journal')}
            disabled={!user?.isEmailVerified}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-sm rounded-lg shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            title={
              !user?.isEmailVerified
                ? 'Email verification required before submission'
                : 'Submit to a journal'
            }
          >
            <FilePlus className="w-4 h-4" />
            Submit to a Journal
          </button>
          <button
            type="button"
            onClick={() => navigate('/author/submit/conference')}
            disabled={!user?.isEmailVerified}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-white border border-indigo-200 hover:bg-indigo-50 text-indigo-700 font-medium text-sm rounded-lg shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            title={
              !user?.isEmailVerified
                ? 'Email verification required before submission'
                : 'Submit to a conference'
            }
          >
            <Users className="w-4 h-4" />
            Submit to a Conference
          </button>
        </div>
      </div>

      {/* Unverified Email Warning */}
      {!user?.isEmailVerified && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between text-xs text-amber-800">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0" />
            <span>
              <strong>Email verification required:</strong> You must verify your email address (
              {user?.email}) before you can initiate or submit new manuscripts.
            </span>
          </div>
          <Link
            to="/verify-email"
            className="font-semibold underline hover:text-amber-950 flex-shrink-0 ml-4"
          >
            Verify Now
          </Link>
        </div>
      )}

      {/* Metrics Row (Real API Data) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between items-start">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Active Submissions
            </span>
            <FileText className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-2xl font-bold font-serif text-slate-900 mt-2">
            {metricsLoading ? (
              <Loader2 className="w-6 h-6 animate-spin text-slate-500" />
            ) : (
              (metrics?.underReviewCount ?? 0)
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">Under peer review</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between items-start">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Drafts in Progress
            </span>
            <Clock className="w-4 h-4 text-amber-700" />
          </div>
          <div className="text-2xl font-bold font-serif text-slate-900 mt-2">
            {metricsLoading ? (
              <Loader2 className="w-6 h-6 animate-spin text-slate-500" />
            ) : (
              (metrics?.draftsCount ?? 0)
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">Unsubmitted drafts</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between items-start">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Revisions Required
            </span>
            <Clock className="w-4 h-4 text-rose-700" />
          </div>
          <div className="text-2xl font-bold font-serif text-slate-900 mt-2">
            {metricsLoading ? (
              <Loader2 className="w-6 h-6 animate-spin text-slate-500" />
            ) : (
              (metrics?.revisionsRequiredCount ?? 0)
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">Pending author response</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between items-start">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Accepted & Published
            </span>
            <Layers className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="text-2xl font-bold font-serif text-slate-900 mt-2">
            {metricsLoading ? (
              <Loader2 className="w-6 h-6 animate-spin text-slate-500" />
            ) : (
              (metrics?.acceptedCount ?? 0) + (metrics?.publishedCount ?? 0)
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">Accepted or published articles</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between items-start">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Conference Submissions
            </span>
            <FileText className="w-4 h-4 text-sky-700" />
          </div>
          <div className="text-2xl font-bold font-serif text-slate-900 mt-2">
            {metricsLoading ? (
              <Loader2 className="w-6 h-6 animate-spin text-slate-500" />
            ) : (
              (metrics?.conferenceSubmissionsCount ?? 0)
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">Separate from the journal counts above</p>
        </div>
      </div>

      {/* Submissions Section */}
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <div>
            <h2 className="text-lg font-serif font-bold text-slate-900">Recent Submissions</h2>
            <p className="text-xs text-slate-500">
              Track your active manuscripts and drafts across review cycles.
            </p>
          </div>
          {recentPapers?.papers && recentPapers.papers.length > 0 && (
            <Link
              to="/author/papers"
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
            >
              View All Submissions ({recentPapers.meta?.totalCount || recentPapers.papers.length})
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>

        {papersLoading ? (
          <div className="p-12 text-center bg-white rounded-xl border border-slate-200">
            <Loader2 className="w-6 h-6 animate-spin text-indigo-600 mx-auto mb-2" />
            <p className="text-xs text-slate-500">Loading your manuscripts...</p>
          </div>
        ) : !recentPapers?.papers || recentPapers.papers.length === 0 ? (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-8 text-center">
            <div className="max-w-md mx-auto space-y-3">
              <div className="inline-flex p-3 bg-slate-100 rounded-full text-slate-500">
                <FileText className="w-8 h-8" />
              </div>
              <h3 className="text-base font-serif font-bold text-slate-900">
                No Submissions on Record
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                You have not initiated any manuscripts yet. Submit your original scholarly research
                for rigorous double-blind peer review.
              </p>
              {user?.isEmailVerified && (
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => navigate('/author/submit/journal')}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium rounded-lg transition-colors"
                  >
                    <FilePlus className="w-4 h-4" />
                    Submit to a Journal
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/author/submit/conference')}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-indigo-200 hover:bg-indigo-50 text-indigo-700 text-xs font-medium rounded-lg transition-colors"
                  >
                    <Users className="w-4 h-4" />
                    Submit to a Conference
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {recentPapers.papers.map((paper) => (
              <PaperCard key={paper.id} paper={paper} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
