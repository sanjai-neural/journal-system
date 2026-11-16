import React from 'react';
import { useAuth } from '../../context/AuthContext.js';
import { Award, BookOpen, CheckCircle, Filter, ShieldCheck, Users } from 'lucide-react';

export const AdminDashboardPage: React.FC = () => {
  const { user } = useAuth();

  return (
    <div className="space-y-8">
      {/* Top Banner / Welcome */}
      <div className="bg-white rounded-xl p-6 shadow-sm border border-slate-200 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
              EDITORIAL / ADMIN PORTAL
            </span>
            <span className="text-xs text-slate-500 font-mono">
              Managing Editor &bull; System Governance
            </span>
          </div>
          <h1 className="text-2xl font-serif font-bold text-slate-900 mt-1">
            Editorial Management Studio
          </h1>
          <p className="text-xs text-slate-500">Authenticated Administrator: {user?.email}</p>
        </div>

        <div className="flex items-center gap-2 text-xs font-medium text-amber-800 bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200">
          <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
          <span>Full Governance Access</span>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between items-start">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Desk Triage
            </span>
            <Filter className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold font-serif text-slate-900 mt-2">0</div>
          <p className="text-[11px] text-slate-500 mt-1">Awaiting initial screening</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between items-start">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Under Review
            </span>
            <Users className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold font-serif text-slate-900 mt-2">0</div>
          <p className="text-[11px] text-slate-500 mt-1">Active Slot 1 & 2 rounds</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between items-start">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              Decision Pending
            </span>
            <Award className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold font-serif text-slate-900 mt-2">0</div>
          <p className="text-[11px] text-slate-500 mt-1">Reviews ready for ruling</p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between items-start">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              In Production
            </span>
            <CheckCircle className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold font-serif text-slate-900 mt-2">0</div>
          <p className="text-[11px] text-slate-500 mt-1">Accepted articles staging</p>
        </div>
      </div>

      {/* Editorial Queue */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-8 text-center">
        <div className="max-w-md mx-auto space-y-3">
          <div className="inline-flex p-3 bg-amber-50 rounded-full text-amber-600">
            <BookOpen className="w-8 h-8" />
          </div>
          <h3 className="text-base font-serif font-bold text-slate-900">Desk Queue Is Clear</h3>
          <p className="text-xs text-slate-500 leading-relaxed">
            All submitted manuscripts have been screened and assigned. As authors submit new papers,
            they will appear here for initial triage and double-blind evaluator assignment.
          </p>
        </div>
      </div>
    </div>
  );
};
