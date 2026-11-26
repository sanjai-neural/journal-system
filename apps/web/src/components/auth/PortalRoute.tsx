import React from 'react';
import type { UserRole } from '@journal/shared-types';
import { ProtectedRoute } from './ProtectedRoute.js';
import { PortalLayout } from '../layout/PortalLayout.js';

/** Role-guarded route wrapped in the portal navigation shell. */
export const PortalRoute: React.FC<{ roles: UserRole[]; children: React.ReactNode }> = ({
  roles,
  children,
}) => (
  <ProtectedRoute allowedRoles={roles}>
    <PortalLayout>{children}</PortalLayout>
  </ProtectedRoute>
);
