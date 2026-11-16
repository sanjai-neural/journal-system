import React from 'react';
import { Link } from 'react-router-dom';
import { PenLine } from 'lucide-react';
import { PortalSignInPage } from './PortalSignInPage.js';

export const AuthorLoginPage: React.FC = () => (
  <PortalSignInPage
    portal="AUTHOR"
    title="Author sign in"
    description="Submit manuscripts, track their review and respond to editorial decisions."
    icon={<PenLine className="h-6 w-6" />}
    footer={
      <p>
        New to the journal?{' '}
        <Link
          to="/author/register"
          className="font-semibold text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
        >
          Create an author account
        </Link>
      </p>
    }
  />
);
