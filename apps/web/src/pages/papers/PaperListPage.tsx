import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FilePlus, Filter, Loader2, ArrowLeft, Users } from 'lucide-react';
import { useAuthorPapers } from '../../hooks/usePapers.js';
import { PaperCard } from '../../components/papers/PaperCard.js';
import { useAuth } from '../../context/AuthContext.js';

export const PaperListPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [page, setPage] = useState<number>(1);

  const { data, isLoading } = useAuthorPapers({
    status: statusFilter || undefined,
    page,
    pageSize: 10,
  });
  const totalPages = data?.meta?.totalPages ?? 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <Link
            to="/author"
            className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
            aria-label="Back to dashboard"
          >
            <ArrowLeft className="w-5 h-5" aria-hidden="true" />
          </Link>
          <div>
            <h1 className="text-2xl font-serif font-bold text-slate-900">All Submissions</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Review and track all your active manuscripts and revision cycles.
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => navigate('/author/submit/journal')}
            disabled={!user?.isEmailVerified}
            className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-medium text-xs rounded-lg shadow-sm transition-colors disabled:opacity-50"
          >
            <FilePlus className="w-4 h-4" />
            Submit to a Journal
          </button>
          <button
            type="button"
            onClick={() => navigate('/author/submit/conference')}
            disabled={!user?.isEmailVerified}
            className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-indigo-200 hover:bg-indigo-50 text-indigo-700 font-medium text-xs rounded-lg shadow-sm transition-colors disabled:opacity-50"
          >
            <Users className="w-4 h-4" />
            Submit to a Conference
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white p-3 rounded-xl border border-slate-200 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-xs text-slate-500 font-semibold uppercase tracking-wider pl-2">
          <Filter className="w-3.5 h-3.5" />
          Status:
        </div>
        {[
          { label: 'All', value: '' },
          { label: 'Drafts', value: 'DRAFT' },
          { label: 'Submitted', value: 'SUBMITTED' },
          { label: 'Under Review', value: 'UNDER_REVIEW' },
          { label: 'Revisions', value: 'REVISION_REQUIRED' },
          { label: 'Accepted', value: 'ACCEPTED' },
          { label: 'Published', value: 'PUBLISHED' },
        ].map((f) => (
          <button
            key={f.value}
            onClick={() => {
              setStatusFilter(f.value);
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
              statusFilter === f.value
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Papers List */}
      {isLoading ? (
        <div className="p-12 text-center bg-white rounded-xl border border-slate-200">
          <Loader2 className="w-6 h-6 animate-spin text-indigo-600 mx-auto mb-2" />
          <p className="text-xs text-slate-500">Loading submissions...</p>
        </div>
      ) : !data?.papers || data.papers.length === 0 ? (
        <div className="p-12 text-center bg-white rounded-xl border border-slate-200">
          <p className="text-sm font-medium text-slate-700">No manuscripts found</p>
          <p className="text-xs text-slate-500 mt-1">
            {statusFilter
              ? 'No manuscripts match the selected status filter.'
              : 'You have not submitted any manuscripts yet.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {data.papers.map((p) => (
            <PaperCard key={p.id} paper={p} />
          ))}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex justify-between items-center pt-4">
              <span className="text-xs text-slate-500">
                Page {data.meta?.page ?? page} of {totalPages} (
                {data.meta?.totalCount ?? data.papers.length} total)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                  className="px-3 py-1.5 border border-slate-200 text-xs rounded text-slate-600 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage(page + 1)}
                  className="px-3 py-1.5 border border-slate-200 text-xs rounded text-slate-600 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
