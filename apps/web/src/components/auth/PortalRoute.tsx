import React from 'react';
import type { UserRole } from '@journal/shared-types';
import { ProtectedRoute } from './ProtectedRoute.js';
import { PortalLayout, type PortalNavigation } from '../layout/PortalLayout.js';

/** Role-guarded route wrapped in the portal navigation shell. */
export const PortalRoute: React.FC<{
  roles: UserRole[];
  children: React.ReactNode;
  navigation?: PortalNavigation;
}> = ({ roles, children, navigation }) => (
  <ProtectedRoute allowedRoles={roles}>
    <PortalLayout navigation={navigation}>{children}</PortalLayout>
  </ProtectedRoute>
);
