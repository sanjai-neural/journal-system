import React from 'react';
import { PaperStatus } from '@journal/shared-types';

interface PaperStatusBadgeProps {
  status: PaperStatus | string;
  className?: string;
}

export const PaperStatusBadge: React.FC<PaperStatusBadgeProps> = ({ status, className = '' }) => {
  const getBadgeStyle = (s: string) => {
    switch (s) {
      case 'DRAFT':
        return 'bg-slate-100 text-slate-800 border-slate-300';
      case 'SUBMITTED':
      case 'ADMIN_SCREENING':
      case 'AWAITING_REVIEWER_ASSIGNMENT':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'UNDER_REVIEW':
      case 'REVIEWS_COMPLETED':
      case 'DECISION_PENDING':
        return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case 'REVISION_REQUIRED':
      case 'REVISION_SUBMITTED':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'ACCEPTED':
      case 'IN_PRODUCTION':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'PUBLISHED':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300';
      case 'DESK_REJECTED':
      case 'REJECTED':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      case 'WITHDRAWAL_REQUESTED':
      case 'WITHDRAWN':
        return 'bg-gray-100 text-gray-600 border-gray-300';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  const formatStatus = (s: string) => {
    return s.replace(/_/g, ' ');
  };

  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wider border ${getBadgeStyle(
        status,
      )} ${className}`}
    >
      {formatStatus(status)}
    </span>
  );
};
