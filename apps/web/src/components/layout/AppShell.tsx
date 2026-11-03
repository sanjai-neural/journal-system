import React from 'react';
import { BookOpen, ShieldCheck, FileText, Database } from 'lucide-react';

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-800">
      {/* Editorial Header */}
      <header className="border-b border-slate-200 bg-white sticky top-0 z-30 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            {/* Journal Identity */}
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-lg bg-slate-900 flex items-center justify-center text-white shadow-sm">
                <BookOpen className="w-5 h-5 text-indigo-400" />
              </div>
              <div>
                <h1 className="text-base font-bold text-slate-900 leading-tight">
                  Journal of Advanced Scholarly Publishing
                </h1>
                <p className="text-xs text-slate-500 font-mono">
                  ISSN 2940-1082 &bull; Double-Blind Peer Reviewed
                </p>
              </div>
            </div>

            {/* Navigation links */}
            <nav className="hidden md:flex items-center space-x-6 text-sm font-medium text-slate-600">
              <span className="flex items-center text-slate-900 hover:text-indigo-600 cursor-pointer transition">
                <FileText className="w-4 h-4 mr-1.5 text-slate-400" />
                Guidelines
              </span>
              <span className="flex items-center text-slate-600 hover:text-indigo-600 cursor-pointer transition">
                <ShieldCheck className="w-4 h-4 mr-1.5 text-slate-400" />
                Ethics & Review Policy
              </span>
              <span className="flex items-center text-slate-600 hover:text-indigo-600 cursor-pointer transition">
                <Database className="w-4 h-4 mr-1.5 text-slate-400" />
                Open Archive
              </span>
            </nav>

            {/* System Phase Pill */}
            <div className="flex items-center space-x-2">
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                Phase 1 &bull; System Foundation
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">{children}</main>

      {/* Academic Footer */}
      <footer className="border-t border-slate-200 bg-white py-6 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row justify-between items-center space-y-2 sm:space-y-0">
          <div>
            &copy; {new Date().getFullYear()} Journal Publishing Management System &bull; All Rights
            Reserved.
          </div>
          <div className="flex items-center space-x-4 text-slate-400">
            <span>Security Verified</span>
            <span>&bull;</span>
            <span>Private Storage Engine</span>
            <span>&bull;</span>
            <span>PostgreSQL & Prisma</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
