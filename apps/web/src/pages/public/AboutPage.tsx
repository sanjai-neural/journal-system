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
import { SITE_DETAILS, SITE_NAME } from '../../content/siteDetails.js';

/** Describes only what the system does; facts about the journal itself come from siteDetails.ts. */
export const AboutPage: React.FC = () => (
  <InfoPage
    title="About the journal"
    intro={`${SITE_NAME} is an open-access scholarly journal. Manuscripts are reviewed under double-blind conditions, and published articles are free for anyone to read.`}
  >
    <InfoSection title="What we publish">
      <p>
        <Detail value={SITE_DETAILS.scope} label="subjects the journal covers" />
      </p>
      <p>
        Published articles appear in the{' '}
        <Link to="/archive" className={infoLink}>
          archive
        </Link>
        , where they can be read and downloaded without an account.
      </p>
    </InfoSection>

    <InfoSection title="How peer review works">
      <p>
        The editors screen each submission first. A manuscript sent for review goes to two
        independent reviewers.
      </p>
      <InfoList
        items={[
          'Authors are not told who reviewed their work.',
          'Reviewers receive an anonymised copy and are not told who wrote it.',
          'A reviewer cannot see the other reviewer’s review before submitting their own.',
          'The reviewers recommend; the editors decide whether to accept, ask for a revision or reject.',
        ]}
      />
    </InfoSection>

    <InfoSection title="Articles published without external review">
      <p>
        The editors may publish some papers, such as editorials and invited papers, on an editorial
        decision alone. Each one is labelled “Editorially accepted — not externally peer reviewed”.
      </p>
    </InfoSection>

    <InfoSection title="Article Processing Fees">
      <p>
        <Detail
          value={SITE_DETAILS.fees}
          label="publication fee, or a statement that there is none"
        />
      </p>
    </InfoSection>

    <InfoSection title="Who runs the journal">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_1fr]">
        <dt className="font-semibold text-slate-900">Publisher</dt>
        <dd>
          <Detail value={SITE_DETAILS.publisher} label="publisher’s legal name" />
        </dd>
        <dt className="font-semibold text-slate-900">Editor-in-chief</dt>
        <dd>
          <Detail value={SITE_DETAILS.editorInChief} label="name and affiliation" />
        </dd>
        <dt className="font-semibold text-slate-900">E-mail</dt>
        <dd>
          <ContactEmail />
        </dd>
      </dl>
    </InfoSection>

    <InfoSection title="Take part">
      <p>
        <Link to="/author/register" className={infoLink}>
          Create an author account
        </Link>{' '}
        to submit a manuscript, or{' '}
        <Link to="/become-an-evaluator" className={infoLink}>
          apply to become a reviewer
        </Link>
        .
      </p>
    </InfoSection>
  </InfoPage>
);
