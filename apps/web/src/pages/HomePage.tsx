import React from 'react';
import { ShieldCheck, FileCheck, Users, EyeOff } from 'lucide-react';
import { HealthCard } from '../components/ui/HealthCard.js';

export const HomePage: React.FC = () => {
  return (
    <div className="space-y-8">
      {/* Hero Section */}
      <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
        <div className="max-w-3xl">
          <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold uppercase tracking-wider mb-4">
            <span>Scholarly Governance</span>
            <span>&bull;</span>
            <span>Double-Blind Peer Review</span>
          </div>
          <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight sm:text-4xl font-serif">
            Empowering Rigorous Scholarly Research &amp; Publication
          </h2>
          <p className="mt-4 text-base text-slate-600 leading-relaxed">
            The Journal Publishing Management System orchestrates the full academic publishing
            lifecycle. Built with strict cryptographic double-blind review isolation, immutable
            manuscript versioning, and authoritative editorial governance.
          </p>
        </div>

        {/* Feature Highlights Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mt-8 pt-8 border-t border-slate-100">
          <div className="flex items-start space-x-3">
            <div className="p-2 bg-indigo-50 rounded-lg text-indigo-600 flex-shrink-0">
              <EyeOff className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Double-Blind Review</h3>
              <p className="text-xs text-slate-500 mt-1">
                Author and evaluator identities strictly partitioned.
              </p>
            </div>
          </div>

          <div className="flex items-start space-x-3">
            <div className="p-2 bg-emerald-50 rounded-lg text-emerald-600 flex-shrink-0">
              <FileCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Immutable Versions</h3>
              <p className="text-xs text-slate-500 mt-1">
                Every revision preserves historical artifacts without overwriting.
              </p>
            </div>
          </div>

          <div className="flex items-start space-x-3">
            <div className="p-2 bg-amber-50 rounded-lg text-amber-600 flex-shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Two-Reviewer Quorum</h3>
              <p className="text-xs text-slate-500 mt-1">
                Independent evaluation reports synthesized prior to decision.
              </p>
            </div>
          </div>

          <div className="flex items-start space-x-3">
            <div className="p-2 bg-sky-50 rounded-lg text-sky-600 flex-shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Auditable Overrides</h3>
              <p className="text-xs text-slate-500 mt-1">
                Full forensic audit trail with mandatory decision reasons.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Live System Connectivity & Telemetry */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Phase 1 Infrastructure Verification
          </h3>
          <span className="text-xs text-slate-400 font-mono">Real-time HTTP Proxy Connection</span>
        </div>
        <HealthCard />
      </div>
    </div>
  );
};
