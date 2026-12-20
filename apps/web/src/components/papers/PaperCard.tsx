import React from 'react';
import { Link } from 'react-router-dom';
import { Calendar, FileText, Users } from 'lucide-react';
import { PaperListItemDTO } from '@journal/shared-types';
import { PaperStatusBadge } from './PaperStatusBadge.js';
import { paperPrimaryAction } from '../../utils/labels.js';

interface PaperCardProps {
  paper: PaperListItemDTO;
}

export const PaperCard: React.FC<PaperCardProps> = ({ paper }) => {
  const formattedDate = new Date(paper.createdAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const action = paperPrimaryAction(paper);

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm hover:shadow-md transition-shadow">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
            {paper.paperCode}
          </span>
          {paper.submissionTarget === 'CONFERENCE' ? (
            <>
              <span className="text-[10px] font-semibold uppercase tracking-wide text-sky-700 bg-sky-50 px-1.5 py-0.5 rounded border border-sky-200">
                Conference
              </span>
              <span className="text-xs text-slate-500">
                &bull; {paper.conference?.name}
                {paper.track ? ` — ${paper.track.name}` : ''}
              </span>
            </>
          ) : (
            <span className="text-xs text-slate-500">&bull; {paper.subjectCategory}</span>
          )}
        </div>
        <PaperStatusBadge status={paper.status} />
      </div>

      <div className="mt-3">
        <Link
          to={`/author/papers/${paper.id}`}
          className="text-base font-serif font-bold text-slate-900 hover:text-indigo-600 transition-colors line-clamp-2"
        >
          {paper.title}
        </Link>
      </div>

      <div className="mt-4 pt-3 flex flex-wrap items-center justify-between text-xs text-slate-500 gap-2 border-t border-slate-50">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1">
            <Users className="w-3.5 h-3.5 text-slate-500" />
            {paper.authorCount} {paper.authorCount === 1 ? 'Author' : 'Authors'}
          </span>
          <span className="flex items-center gap-1">
            <FileText className="w-3.5 h-3.5 text-slate-500" />v{paper.currentVersion}
          </span>
          <span className="flex items-center gap-1">
            <Calendar className="w-3.5 h-3.5 text-slate-500" />
            {formattedDate}
          </span>
        </div>

        <Link
          to={action.to}
          className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:text-indigo-800 transition-colors"
        >
          {action.label}
        </Link>
      </div>
    </div>
  );
};
