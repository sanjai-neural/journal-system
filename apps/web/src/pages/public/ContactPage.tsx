import React from 'react';
import { Link } from 'react-router-dom';
import {
  ContactEmail,
  Detail,
  InfoList,
  InfoPage,
  InfoSection,
  infoLink,
} from '../../components/public/InfoPage.js';
import { SITE_DETAILS } from '../../content/siteDetails.js';

export const ContactPage: React.FC = () => (
  <InfoPage
    title="Contact us"
    intro="E-mail the editorial office with any question about the journal, a submission or your account."
  >
    <InfoSection title="Editorial office">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_1fr]">
        <dt className="font-semibold text-slate-900">E-mail</dt>
        <dd>
          <ContactEmail />
        </dd>
        <dt className="font-semibold text-slate-900">Postal address</dt>
        <dd>
          <Detail value={SITE_DETAILS.postalAddress} label="postal address" />
        </dd>
      </dl>
    </InfoSection>

    <InfoSection title="What to include">
      <InfoList
        items={[
          'About a submission: the paper code shown in your author account, and the e-mail address you registered with.',
          'About a published article: its title or web address, and what needs correcting.',
          'About your account: the e-mail address you registered with. Never send us your password.',
          'About your personal data: what you would like us to do, such as send you a copy or correct something.',
        ]}
      />
      <p>
        Please do not send manuscripts by e-mail. Submit them through your{' '}
        <Link to="/author/login" className={infoLink}>
          author account
        </Link>
        , so that they stay private and can be reviewed anonymously.
      </p>
    </InfoSection>

    <InfoSection title="Quick answers">
      <InfoList
        items={[
          <>
            Forgotten your password?{' '}
            <Link to="/forgot-password" className={infoLink}>
              Reset it here
            </Link>
            .
          </>,
          <>
            Want to review for us?{' '}
            <Link to="/become-an-evaluator" className={infoLink}>
              Apply to become an evaluator
            </Link>
            .
          </>,
          <>
            Want to know how we use your data? Read the{' '}
            <Link to="/privacy" className={infoLink}>
              privacy policy
            </Link>
            .
          </>,
        ]}
      />
    </InfoSection>
  </InfoPage>
);
