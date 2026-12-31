import React from 'react';
import {
  ContactEmail,
  Detail,
  InfoList,
  InfoPage,
  InfoSection,
} from '../../components/public/InfoPage.js';
import { SITE_DETAILS, SITE_NAME } from '../../content/siteDetails.js';

/**
 * Every statement describes what the system stores and does (apps/api/prisma/schema.prisma, cookie.util.ts,
 * public-view.ts) and where it is hosted (docs/HOSTINGER_DEPLOY.md). Change the page when one of those changes.
 */
export const PrivacyPage: React.FC = () => (
  <InfoPage
    title="Privacy policy"
    intro={`This page explains what personal data ${SITE_NAME} collects, why, who can see it and what you can ask us to do with it.`}
  >
    <p className="text-sm text-slate-700">
      Effective from:{' '}
      <Detail value={SITE_DETAILS.privacyEffectiveDate} label="date this policy takes effect" />
    </p>

    <InfoSection title="Who is responsible">
      <p>
        Your data is handled by Aasan Editorial Team,{' '}
        <Detail value={SITE_DETAILS.postalAddress} label="postal address" />. For anything about
        your data, write to <ContactEmail />.
      </p>
    </InfoSection>

    <InfoSection title="What we collect">
      <InfoList
        items={[
          <>
            <strong>Account holders:</strong> name, e-mail address and password. The password is
            stored only in a scrambled (hashed) form that we cannot read.
          </>,
          <>
            <strong>Authors:</strong> affiliation, department, country and, if given, title, ORCID
            iD and biography.
          </>,
          <>
            <strong>Co-authors:</strong> name, e-mail address, affiliation, country and any ORCID
            iD, entered by the person who submits the paper. Submitting authors should tell their
            co-authors before adding them.
          </>,
          <>
            <strong>Reviewer applicants:</strong> name, e-mail address, affiliation, discipline,
            keywords, any ORCID iD, a CV and a profile photo.
          </>,
          <>
            <strong>Reviewers:</strong> affiliation, department, country, discipline, areas of
            expertise, any ORCID iD, and a profile photo. Location and camera details are removed
            from the photo when you upload it.
          </>,
          <>
            <strong>Work on papers:</strong> manuscripts and other files, reviews, recommendations,
            editorial decisions and conflict-of-interest declarations.
          </>,
          <>
            <strong>Security records:</strong> the IP address and browser type used to sign in or
            take certain actions, what was done and when.
          </>,
        ]}
      />
    </InfoSection>

    <InfoSection title="Why we use it">
      <InfoList
        items={[
          'To run your account and keep it secure.',
          'To receive, review, decide on and publish papers.',
          'To assess applications from reviewers and invite them to review.',
          'To send e-mails about your account, submissions and reviews.',
          'To keep a reliable record of editorial decisions and to investigate misuse.',
        ]}
      />
      <p>We do not sell personal data, show advertising or use analytics trackers.</p>
    </InfoSection>

    <InfoSection title="Who can see it">
      <InfoList
        items={[
          'The editors can see submissions, author details, reviews and reviewer details.',
          'A reviewer’s profile photo is seen only by that reviewer and the editors, never by authors.',
          'Reviewers see an anonymised manuscript. The system does not show them who wrote it.',
          'Authors see the feedback written for them, but not who reviewed their paper or the reviewers’ confidential comments to the editors.',
          'Anyone can see a published article: its text and files, and each author’s name, affiliation and any ORCID iD.',
        ]}
      />
      <p>
        Three companies store or process data for us. Hostinger runs the website, its files and our
        e-mail. Supabase hosts the database, which is located in Mumbai, India. Razorpay takes
        publication fees: when you choose to pay one, we send it your name, your e-mail address, the
        amount and the paper’s reference number. You enter your payment details on Razorpay’s own
        page, and we never see or store your card or bank details.
      </p>
    </InfoSection>

    <InfoSection title="Cookies">
      <p>
        We set one cookie, only when you sign in. It keeps you signed in until you sign out, or
        until you have not used the site for 7 days. You can read the archive without any cookie.
      </p>
    </InfoSection>

    <InfoSection title="How long we keep it">
      <InfoList
        items={[
          'Published articles and the names of their authors stay in the public archive as part of the scholarly record.',
          'Submitted papers, reviews, editorial decisions and the security record are kept permanently, so that decisions can be checked later.',
          'Account details are kept while the account exists.',
          'A reviewer’s profile photo is deleted when the reviewer replaces it.',
          <>
            Unsuccessful reviewer applications, including CVs and photos, are kept for{' '}
            <Detail value={SITE_DETAILS.applicationRetention} label="how long" />.
          </>,
        ]}
      />
    </InfoSection>

    <InfoSection title="Your choices">
      <p>
        You can correct your profile in your account. You can also write to <ContactEmail /> to ask
        for a copy of your data, a correction, or deletion. We may need to confirm who you are
        first.
      </p>
      <p>
        We cannot always delete everything. Published articles and records of peer review may have
        to stay, and if so we will explain why.
      </p>
    </InfoSection>

    <InfoSection title="Changes to this policy">
      <p>If we change how we use personal data, we will update this page and its date.</p>
    </InfoSection>
  </InfoPage>
);
