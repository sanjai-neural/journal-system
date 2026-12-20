import React from 'react';
import { Link } from 'react-router-dom';
import {
  Detail,
  InfoList,
  InfoPage,
  InfoSection,
  infoLink,
} from '../../components/public/InfoPage.js';
import { SITE_DETAILS } from '../../content/siteDetails.js';

/**
 * New public page (docs/ui/REDESIGN_PLAN.md stage 3, decision #3). Every number here matches what the
 * submission checklist and upload limits actually enforce (apps/api/src/modules/papers/
 * submission-checklist.ts, apps/api/src/middlewares/file-upload.middleware.ts) — nothing invented.
 */
export const GuidelinesPage: React.FC = () => (
  <InfoPage
    title="Publishing guidelines"
    intro="What to prepare before you submit, and what happens to your manuscript afterwards."
  >
    <InfoSection title="Scope">
      <p>
        <Detail value={SITE_DETAILS.scope} label="subjects the journal covers" />
      </p>
    </InfoSection>

    <InfoSection title="Preparing your manuscript">
      <InfoList
        items={[
          'PDF or Microsoft Word (.docx), up to 25 MB.',
          'An abstract of 150–350 words is expected (advisory, not a hard limit) and 3–10 keywords.',
          'Every co-author\u2019s name, affiliation, country and e-mail address, with one marked as the corresponding author.',
          <>
            A second, <strong>anonymised copy</strong> for reviewers: no author names, affiliations,
            institutions or funding acknowledgements, and no file metadata that could identify you.
            This is what evaluators read — never the original file.
          </>,
        ]}
      />
    </InfoSection>

    <InfoSection title="What happens after you submit">
      <InfoList
        items={[
          'The editors screen every submission first, and may desk-reject one that is out of scope or incomplete.',
          'A paper sent for review is assessed independently by two evaluators, each scoring six criteria (research originality, technical quality, methodology, results and analysis, writing and presentation, references and citations) from 1 to 5.',
          'Neither evaluator sees the other\u2019s review, recommendation or identity until their own is submitted.',
          'The editors weigh both reviews and render one official decision: accept, minor revision, major revision, or reject.',
          'A requested revision becomes a new, separately reviewed version of your paper; nothing is overwritten.',
        ]}
      />
      <p>
        Some papers — editorials, invited pieces, corrections — are accepted on an editorial
        decision alone, without external review. Each one is labelled “Editorially accepted — not
        externally peer reviewed”, so readers always know how a piece was judged.
      </p>
    </InfoSection>

    <InfoSection title="During review">
      <p>
        Peer review here is double-blind: you will not learn who reviewed your paper, and evaluators
        are never told who wrote it. You can track every stage — screening, review, decision — from
        your author dashboard, and you will see the reviewers&rsquo; feedback as soon as the editors
        decide, without their identities or confidential notes to the editors.
      </p>
    </InfoSection>

    <InfoSection title="After acceptance">
      <p>
        Accepted papers are prepared for production and published in the open-access{' '}
        <Link to="/archive" className={infoLink}>
          archive
        </Link>
        , free to read and download, with a ready-made citation.
      </p>
    </InfoSection>

    <InfoSection title="Ready to submit?">
      <p>
        <Link to="/author/register" className={infoLink}>
          Create an author account
        </Link>{' '}
        to submit to a journal or a conference.
      </p>
    </InfoSection>
  </InfoPage>
);
