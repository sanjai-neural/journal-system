import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { PortalSignInPage } from './PortalSignInPage.js';

/**
 * Editorial-office sign-in. Deliberately has no registration link, is not linked from any public page, and asks
 * search engines to ignore it. Administrator accounts exist only through the server-side bootstrap command.
 */
export const AdminLoginPage: React.FC = () => (
  <PortalSignInPage
    portal="ADMIN"
    title="Editorial office sign in"
    description="Restricted to journal administrators."
    icon={<ShieldCheck className="h-6 w-6" />}
    noindex
  />
);
