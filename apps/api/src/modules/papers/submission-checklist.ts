import type {
  SubmissionAdvisory,
  SubmissionChecklistItem,
  SubmissionValidationChecks,
} from '@journal/shared-types';

interface ChecklistInput {
  checks: SubmissionValidationChecks;
  abstract: string;
  keywords: string[];
  roster: Array<{ userId: string | null; email: string }>;
  submitter: { id: string; email: string };
  /** CONFERENCE swaps the "Subject category" item for "Conference track". */
  isConference?: boolean;
}

const ABSTRACT_MIN_WORDS = 150;
const ABSTRACT_MAX_WORDS = 350;
const KEYWORDS_MIN = 3;

type Definition = Omit<SubmissionChecklistItem, 'passed' | 'hint'> & { hint: string };

/** Display order and wording of the required items. Wording lives here only. */
const REQUIRED: Definition[] = [
  { id: 'hasTitle', label: 'Title', fixStep: 1, hint: 'Enter a title of at least 10 characters.' },
  {
    id: 'hasAbstract',
    label: 'Abstract',
    fixStep: 1,
    hint: 'Write an abstract of at least 50 characters.',
  },
  {
    id: 'hasSubjectCategory',
    label: 'Subject category',
    fixStep: 1,
    hint: 'Choose a subject category.',
  },
  {
    id: 'hasTrack',
    label: 'Conference track',
    fixStep: 1,
    hint: 'Choose a track.',
  },
  { id: 'hasKeywords', label: 'Keywords', fixStep: 1, hint: 'Add at least one keyword.' },
  {
    id: 'hasAtLeastOneAuthor',
    label: 'Author list',
    fixStep: 2,
    hint: 'Add every author, in contributor order.',
  },
  {
    id: 'hasCorrespondingAuthor',
    label: 'Corresponding author',
    fixStep: 2,
    hint: 'Mark exactly one author as the corresponding author.',
  },
  {
    id: 'hasManuscriptFile',
    label: 'Original and anonymised manuscript files',
    fixStep: 3,
    hint: 'Upload both the original and the anonymised copy (PDF or DOCX).',
  },
  {
    id: 'emailVerified',
    label: 'Verified e-mail address',
    fixStep: null,
    hint: 'Open the verification link sent to your address, then return here.',
  },
  {
    id: 'isDraft',
    label: 'Still a draft',
    fixStep: null,
    hint: 'This manuscript has already been submitted and can no longer be edited.',
  },
];

const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

/**
 * Pre-submission checklist for the author's OWN draft: the required items (the same checks that gate submission) with
 * fix guidance, and a few non-blocking advisories derived only from data the system actually holds.
 */
export function buildChecklist(input: ChecklistInput): {
  items: SubmissionChecklistItem[];
  advisories: SubmissionAdvisory[];
} {
  // The inactive one of the two (subject category for a conference paper, track for a journal paper) is never
  // shown: its check is trivially true (papers.service.ts), so filtering here keeps the two lists disjoint.
  const items = REQUIRED.filter(
    (def) =>
      (def.id !== 'hasSubjectCategory' && def.id !== 'hasTrack') ||
      (input.isConference ? def.id === 'hasTrack' : def.id === 'hasSubjectCategory'),
  ).map<SubmissionChecklistItem>((def) => {
    const passed = input.checks[def.id];
    return {
      id: def.id,
      label: def.label,
      passed,
      hint: passed ? null : def.hint,
      fixStep: passed ? null : def.fixStep,
    };
  });

  const advisories: SubmissionAdvisory[] = [];
  const words = wordCount(input.abstract);
  if (input.checks.hasAbstract && (words < ABSTRACT_MIN_WORDS || words > ABSTRACT_MAX_WORDS)) {
    advisories.push({
      id: 'ABSTRACT_LENGTH',
      label: 'Abstract length',
      detail: `Your abstract has ${words} words; most journals expect ${ABSTRACT_MIN_WORDS}–${ABSTRACT_MAX_WORDS}.`,
      fixStep: 1,
    });
  }
  if (input.checks.hasKeywords && input.keywords.length < KEYWORDS_MIN) {
    advisories.push({
      id: 'KEYWORD_COUNT',
      label: 'Keywords',
      detail: `You listed ${input.keywords.length}; three or more help editors find suitable reviewers.`,
      fixStep: 1,
    });
  }
  const submitterEmail = input.submitter.email.toLowerCase();
  const onRoster = input.roster.some(
    (a) => a.userId === input.submitter.id || a.email.toLowerCase() === submitterEmail,
  );
  if (input.checks.hasAtLeastOneAuthor && !onRoster) {
    advisories.push({
      id: 'SUBMITTER_NOT_ON_ROSTER',
      label: 'You are not on the author list',
      detail:
        'You are submitting on behalf of the authors. If you are an author too, add yourself.',
      fixStep: 2,
    });
  }
  return { items, advisories };
}
