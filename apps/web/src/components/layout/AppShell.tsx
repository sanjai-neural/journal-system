import React from 'react';
import { Navbar } from './Navbar.js';

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-800">
      <Navbar />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {children}
      </main>

      <footer className="border-t border-slate-200 bg-white py-6 mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <p>
            &copy; {new Date().getFullYear()} Journal of Advanced Research. All rights reserved. Peer
            review governed by double-blind confidentiality.
          </p>
          <div className="flex gap-4">
            <span className="hover:text-slate-700 cursor-pointer">Editorial Policies</span>
            <span>&bull;</span>
            <span className="hover:text-slate-700 cursor-pointer">Publication Ethics</span>
            <span>&bull;</span>
            <span className="hover:text-slate-700 cursor-pointer">Archive Integrity</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
