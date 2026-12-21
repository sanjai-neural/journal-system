import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Home, ShieldX } from 'lucide-react';
import { useAuth } from '../context/AuthContext.js';

export const UnauthorizedPage: React.FC = () => {
  const { user } = useAuth();

  const getPortalLink = () => {
    if (!user) return '/login';
    switch (user.role) {
      case 'ADMIN':
        return '/admin';
      case 'EVALUATOR':
        return '/evaluator';
      case 'AUTHOR':
      default:
        return '/author';
    }
  };

  return (
    <div className="max-w-lg mx-auto my-16 p-8 bg-white rounded-xl shadow-sm border border-slate-200 text-center">
      <div className="inline-flex p-4 bg-danger-50 text-danger-600 rounded-full mb-4">
        <ShieldX className="w-10 h-10" />
      </div>

      <h1 className="text-2xl font-serif font-bold text-slate-900 mb-2">
        Access Restricted &bull; 403 Forbidden
      </h1>

      <p className="text-sm text-slate-600 leading-relaxed mb-6">
        Your current account role (
        <span className="font-semibold text-slate-800">{user?.role || 'Guest'}</span>) does not have
        authorization to access this area. The journal enforces strict role boundaries between
        Authors, Peer Evaluators, and Editorial Administrators.
      </p>

      <div className="p-4 bg-slate-50 rounded-lg text-xs text-slate-500 mb-8 border border-slate-200 text-left">
        <p className="font-semibold text-slate-700 mb-1">Confidentiality Governance Note:</p>
        <p>
          Peer review integrity requires complete separation of editorial records, reviewer
          evaluations, and author identities.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
        <Link
          to={getPortalLink()}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-medium text-sm rounded-lg transition-colors shadow-sm"
        >
          <Home className="w-4 h-4" />
          Return to My Dashboard
        </Link>
        <Link
          to="/"
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-white hover:bg-slate-100 text-slate-700 font-medium text-sm rounded-lg border border-slate-300 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Journal Homepage
        </Link>
      </div>
    </div>
  );
};
