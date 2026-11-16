import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { BookOpen, LogOut, ShieldAlert, User as UserIcon } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.js';
import { NotificationBell } from './NotificationBell.js';
import { loginPathFor } from '../../utils/portals.js';
import type { UserRole } from '@journal/shared-types';

export const Navbar: React.FC = () => {
  const { user, isAuthenticated, logout, logoutAll } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // The editorial-office sign-in page shows a bare header: no public navigation, no registration or application links.
  const bareHeader = pathname === '/admin/login' && !isAuthenticated;
  const [showLogoutAllModal, setShowLogoutAllModal] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleOrdinaryLogout = async () => {
    try {
      setIsLoggingOut(true);
      const destination = user ? loginPathFor(user.role) : '/login';
      await logout();
      navigate(destination);
    } finally {
      setIsLoggingOut(false);
    }
  };

  const handleUniversalLogout = async () => {
    try {
      setIsLoggingOut(true);
      const destination = user ? loginPathFor(user.role) : '/login';
      await logoutAll();
      setShowLogoutAllModal(false);
      navigate(destination);
    } finally {
      setIsLoggingOut(false);
    }
  };

  const getRoleBadge = (role: UserRole) => {
    switch (role) {
      case 'ADMIN':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
            ADMINISTRATOR
          </span>
        );
      case 'EVALUATOR':
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
            EVALUATOR
          </span>
        );
      case 'AUTHOR':
      default:
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
            AUTHOR
          </span>
        );
    }
  };

  const getPortalLink = (role: UserRole) => {
    switch (role) {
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
    <>
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16 items-center">
            {/* Branding */}
            <div className="flex items-center gap-3">
              <Link to="/" className="flex items-center gap-2 group">
                <div className="p-2 bg-slate-900 text-white rounded-lg group-hover:bg-indigo-900 transition-colors">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-base font-serif font-bold text-slate-900 block leading-tight">
                    Journal of Advanced Research
                  </span>
                  <span className="text-[11px] font-sans text-slate-500 uppercase tracking-widest block">
                    Peer Review & Governance
                  </span>
                </div>
              </Link>
            </div>

            {/* Right Nav / Auth Controls */}
            {bareHeader ? null : (
              <nav className="flex items-center gap-4" aria-label="Primary">
                <Link
                  to="/archive"
                  className="text-sm font-medium text-slate-700 hover:text-indigo-900 transition-colors hidden sm:block"
                >
                  Archive
                </Link>
                {isAuthenticated && user ? (
                  <>
                    <NotificationBell />
                    <Link
                      to={getPortalLink(user.role)}
                      className="text-sm font-medium text-slate-700 hover:text-indigo-900 transition-colors hidden sm:block"
                    >
                      Dashboard
                    </Link>
                    {user.role === 'AUTHOR' && (
                      <Link
                        to="/author/papers"
                        className="text-sm font-medium text-slate-700 hover:text-indigo-900 transition-colors hidden sm:block"
                      >
                        Submissions
                      </Link>
                    )}

                    <div className="h-5 w-px bg-slate-200 hidden sm:block" />

                    {/* User Profile & Badges */}
                    <div className="flex items-center gap-2.5">
                      <UserIcon className="w-4 h-4 text-slate-400" />
                      <div className="text-left hidden md:block">
                        <div className="text-xs font-semibold text-slate-800 leading-none">
                          {user.firstName ? `${user.firstName} ${user.lastName}` : user.email}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate max-w-[150px]">
                          {user.email}
                        </div>
                      </div>
                      {getRoleBadge(user.role)}
                    </div>

                    <div className="h-5 w-px bg-slate-200" />

                    {/* Logout Dropdown / Actions */}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleOrdinaryLogout}
                        disabled={isLoggingOut}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors border border-slate-200 disabled:opacity-50"
                        title="Sign out of this browser"
                      >
                        <LogOut className="w-3.5 h-3.5 text-slate-500" />
                        <span>Sign Out</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowLogoutAllModal(true)}
                        disabled={isLoggingOut}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:text-rose-900 hover:bg-rose-50 rounded-md transition-colors border border-rose-200 disabled:opacity-50"
                        title="Revoke sessions on all devices"
                      >
                        <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                        <span className="hidden lg:inline">Sign Out All</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center gap-3">
                    <Link
                      to="/login"
                      className="text-sm font-medium text-slate-700 hover:text-slate-900 px-3 py-1.5 rounded-md hover:bg-slate-100 transition-colors"
                    >
                      Log In
                    </Link>
                    <Link
                      to="/author/register"
                      className="text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 px-4 py-1.5 rounded-md shadow-sm transition-colors"
                    >
                      Register as Author
                    </Link>
                  </div>
                )}
              </nav>
            )}
          </div>
        </div>
      </header>

      {/* Universal Logout Confirmation Modal */}
      {showLogoutAllModal && (
        <div
          role="dialog"
          aria-labelledby="modal-title"
          aria-modal="true"
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-lg max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="p-2 bg-rose-50 rounded-full">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h3 id="modal-title" className="text-lg font-serif font-bold text-slate-900">
                Confirm Universal Sign Out
              </h3>
            </div>

            <p className="text-sm text-slate-600 leading-relaxed">
              This action will securely terminate{' '}
              <strong>all active sessions across all devices</strong> (laptops, workstations, mobile
              devices) linked to your academic account. You will need to re-authenticate on all
              devices.
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowLogoutAllModal(false)}
                disabled={isLoggingOut}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-md border border-slate-300 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleUniversalLogout}
                disabled={isLoggingOut}
                className="px-4 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md shadow-sm transition-colors disabled:opacity-50"
              >
                {isLoggingOut ? 'Terminating Sessions...' : 'Sign Out All Devices'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
