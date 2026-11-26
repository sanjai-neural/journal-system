import React from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';

/** /admin/submissions[/:id] (old notifications and bookmarks) to today's addresses, keeping any query. */
export const LegacySubmissionsRedirect: React.FC = () => {
  const { paperId } = useParams<{ paperId: string }>();
  const { search } = useLocation();
  const path = paperId ? `/admin/papers/${encodeURIComponent(paperId)}` : '/admin/papers';
  return <Navigate to={`${path}${search}`} replace />;
};
