import React from 'react';
import type { UserRole } from '@journal/shared-types';
import { ProtectedRoute } from './ProtectedRoute.js';

/**
 * Role-guarded route. The portal shell itself (sidebar, top bar) is AppShell's job since stage 4 — it
 * wraps every signed-in page, including the two outside any one role's portal (Notifications, Account
 * Security) — so this is now a thin, named alias for `ProtectedRoute` kept for its many call sites.
 */
export const PortalRoute: React.FC<{ roles: UserRole[]; children: React.ReactNode }> = ({
  roles,
  children,
}) => <ProtectedRoute allowedRoles={roles}>{children}</ProtectedRoute>;
