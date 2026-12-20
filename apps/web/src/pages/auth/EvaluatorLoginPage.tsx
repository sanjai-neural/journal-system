import React from 'react';
import { Link } from 'react-router-dom';
import { ClipboardCheck } from 'lucide-react';
import { PortalSignInPage } from './PortalSignInPage.js';

export const EvaluatorLoginPage: React.FC = () => (
  <PortalSignInPage
    portal="EVALUATOR"
    title="Evaluator sign in"
    description="Review assigned manuscripts under double-blind conditions."
    icon={<ClipboardCheck className="h-6 w-6" />}
    footer={
      <div className="space-y-2">
        <p>
          Received an invitation?{' '}
          <Link
            to="/evaluator/accept-invitation"
            className="font-semibold text-accent-700 underline underline-offset-2 hover:text-accent-900"
          >
            Activate your account
          </Link>
        </p>
        <p>
          Interested in reviewing?{' '}
          <Link
            to="/become-an-evaluator"
            className="font-semibold text-accent-700 underline underline-offset-2 hover:text-accent-900"
          >
            Apply to become an evaluator
          </Link>
        </p>
      </div>
    }
  />
);
