import { env } from '../../config/env.js';
import { formatInr } from '../../utils/money.js';
import { emailService } from './email.service.js';
import type { EmailSendResult } from './email.types.js';
import { renderGenericEmail, type GenericEmailContent } from './templates/generic.template.js';

const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export const formatDate = (date: Date): string => dateFormatter.format(date);

const portalUrl = (path: string): string => `${env.FRONTEND_URL}${path}`;

/**
 * `brandName` overrides the header/footer name for a conference paper's e-mail (its conference name, never
 * the word "journal" — AGENTS.md §3.4 / docs/CONFERENCE_DESIGN.md §0.D). Omitted, it defaults to the journal.
 */
async function dispatch(
  to: string,
  content: GenericEmailContent,
  brandName?: string,
): Promise<EmailSendResult> {
  const { subject, html, text } = renderGenericEmail(content, {
    journalName: brandName ?? env.JOURNAL_NAME,
    supportEmail: env.SUPPORT_EMAIL,
  });
  return emailService.sendMail({
    to,
    subject,
    html,
    text,
    fromName: env.EMAIL_FROM_NAME,
    fromAddress: env.EMAIL_FROM_ADDRESS,
  });
}

/**
 * Typed transactional emails for every peer-review workflow event. Callers dispatch these AFTER the
 * database transaction commits and treat a failed send as a recoverable, audited condition.
 *
 * Double-blind rule: nothing addressed to an evaluator ever contains author identities, and nothing
 * addressed to an author ever contains evaluator identities.
 */
export const notificationEmails = {
  evaluatorApplicationReceived(to: string, name: string): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: 'We received your application to join our reviewer panel',
      recipientName: name,
      heading: 'Thank you for applying',
      paragraphs: [
        'We have received your application to become a reviewer. The editors will review your profile and CV, and we will contact you by e-mail once a decision has been made.',
        'No account has been created yet. If your application is approved you will receive a personal, single-use invitation link to activate your reviewer account.',
      ],
      footnote:
        'If you did not submit this application you can ignore this message; nothing will happen without your action.',
    });
  },

  evaluatorApplicationDeclined(to: string, name: string): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: 'Your application to join our reviewer panel',
      recipientName: name,
      heading: 'Update on your application',
      paragraphs: [
        'Thank you for your interest in reviewing for us and for the time you took to apply.',
        'After careful consideration we are not able to offer you a place on the reviewer panel at this time. This reflects the current needs of the journal rather than a judgement of your expertise, and we warmly encourage you to apply again in the future.',
        'We are grateful for your willingness to support scholarly peer review.',
      ],
    });
  },

  submissionReceived(
    to: string,
    name: string,
    p: {
      paperCode: string;
      title: string;
      paperId: string;
      /** Set for a CONFERENCE paper: used as the e-mail's brand name instead of the journal's. */
      conferenceName?: string;
    },
  ): Promise<EmailSendResult> {
    return dispatch(
      to,
      {
        subject: `Submission received — ${p.paperCode}`,
        recipientName: name,
        heading: 'We have received your manuscript',
        paragraphs: [
          p.conferenceName
            ? 'Thank you for submitting your manuscript. The editorial office will now screen it for scope and formatting.'
            : 'Thank you for submitting your manuscript. The editorial office will now screen it for scope and formatting before it is sent for double-blind peer review.',
        ],
        highlights: [
          { label: 'Manuscript ID', value: p.paperCode },
          { label: 'Title', value: p.title },
        ],
        button: { label: 'Track your submission', url: portalUrl(`/author/papers/${p.paperId}`) },
      },
      p.conferenceName,
    );
  },

  deskRejected(
    to: string,
    name: string,
    p: {
      paperCode: string;
      title: string;
      notes: string;
      paperId: string;
      /** Set for a CONFERENCE paper: used as the e-mail's brand name instead of the journal's. */
      conferenceName?: string;
    },
  ): Promise<EmailSendResult> {
    return dispatch(
      to,
      {
        subject: `Editorial decision — ${p.paperCode}`,
        recipientName: name,
        heading: 'Editorial screening outcome',
        paragraphs: [
          'After initial editorial screening we are unable to send your manuscript for external peer review. The editor’s note is included below.',
        ],
        highlights: [
          { label: 'Manuscript ID', value: p.paperCode },
          { label: 'Title', value: p.title },
        ],
        quote: p.notes,
        button: { label: 'View submission', url: portalUrl(`/author/papers/${p.paperId}`) },
      },
      p.conferenceName,
    );
  },

  reviewInvitation(
    to: string,
    name: string,
    p: {
      paperTitle: string;
      subjectCategory: string;
      reviewDeadline: Date;
      responseUrl: string;
      invitationExpiryDays: number;
    },
  ): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: `Invitation to review a manuscript — ${p.subjectCategory}`,
      recipientName: name,
      heading: 'Invitation to peer review',
      paragraphs: [
        'You have been invited to evaluate a manuscript under our double-blind peer review policy. The author details are withheld from you, and your identity will never be disclosed to the authors or to the other reviewer.',
        `Please accept or decline within ${p.invitationExpiryDays} days using the link below.`,
      ],
      highlights: [
        { label: 'Manuscript title', value: p.paperTitle },
        { label: 'Subject', value: p.subjectCategory },
        { label: 'Review due', value: formatDate(p.reviewDeadline) },
      ],
      button: { label: 'Respond to invitation', url: p.responseUrl },
    });
  },

  conferenceCommitteeInvitation(
    to: string,
    name: string,
    p: {
      conferenceName: string;
      conferenceAcronym: string;
      responseUrl: string;
      invitationExpiryDays: number;
    },
  ): Promise<EmailSendResult> {
    return dispatch(
      to,
      {
        subject: `Invitation to join the ${p.conferenceAcronym} Program Committee`,
        recipientName: name,
        heading: 'Invitation to the Program Committee',
        paragraphs: [
          `You have been invited to join the Program Committee of ${p.conferenceName} (${p.conferenceAcronym}), reviewing submissions under the same double-blind policy as our journal.`,
          `Please accept or decline within ${p.invitationExpiryDays} days using the link below.`,
        ],
        button: { label: 'Respond to invitation', url: p.responseUrl },
      },
      p.conferenceName,
    );
  },

  reviewReminder(
    to: string,
    name: string,
    p: { paperTitle: string; deadline: Date; url: string; kind: 'INVITATION' | 'REVIEW' },
  ): Promise<EmailSendResult> {
    const invitation = p.kind === 'INVITATION';
    return dispatch(to, {
      subject: invitation
        ? 'Reminder: review invitation awaiting your response'
        : 'Reminder: review due soon',
      recipientName: name,
      heading: invitation ? 'Invitation reminder' : 'Review deadline approaching',
      paragraphs: [
        invitation
          ? 'This is a friendly reminder that a review invitation is still awaiting your response.'
          : 'This is a friendly reminder that your evaluation is due shortly. If you need more time, please contact the editorial office.',
      ],
      highlights: [
        { label: 'Manuscript title', value: p.paperTitle },
        { label: invitation ? 'Respond by' : 'Review due', value: formatDate(p.deadline) },
      ],
      button: { label: invitation ? 'Respond to invitation' : 'Open review workspace', url: p.url },
    });
  },

  assignmentCancelled(
    to: string,
    name: string,
    p: { paperTitle: string },
  ): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: 'Review assignment withdrawn',
      recipientName: name,
      paragraphs: [
        'The editorial office has withdrawn the following review assignment. No further action is required from you, and we thank you for your willingness to help.',
      ],
      highlights: [{ label: 'Manuscript title', value: p.paperTitle }],
    });
  },

  editorialDecision(
    to: string,
    name: string,
    p: {
      paperCode: string;
      title: string;
      decisionLabel: string;
      letter: string;
      revisionDeadline?: Date | null;
      paperId: string;
      isOverride?: boolean;
      /** Editorial direct publication: no peer review happened and there is no reviewer feedback. */
      withoutReview?: boolean;
      /** The publication fee still to be paid, if any. */
      feeInr?: number | null;
    },
  ): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: `Editorial decision — ${p.paperCode}: ${p.decisionLabel}`,
      recipientName: name,
      heading: p.isOverride ? 'Updated editorial decision' : 'Editorial decision',
      paragraphs: [
        p.withoutReview
          ? 'The editors have accepted your manuscript by editorial decision.'
          : p.isOverride
            ? 'The editors have reviewed your manuscript again and issued the following updated decision.'
            : 'A decision has been made on your manuscript following peer review.',
        ...(p.feeInr
          ? [
              `A publication fee of ${formatInr(p.feeInr)} is due before your article can be published. Sign in and open your submission to pay it.`,
            ]
          : []),
      ],
      highlights: [
        { label: 'Manuscript ID', value: p.paperCode },
        { label: 'Title', value: p.title },
        { label: 'Decision', value: p.decisionLabel },
        ...(p.revisionDeadline
          ? [{ label: 'Revision due', value: formatDate(p.revisionDeadline) }]
          : []),
      ],
      quote: p.letter,
      button: {
        label: p.withoutReview ? 'View your submission' : 'Read reviewer feedback',
        url: portalUrl(`/author/papers/${p.paperId}`),
      },
    });
  },

  revisionReceived(
    to: string,
    name: string,
    p: { paperCode: string; title: string; versionNumber: number; paperId: string },
  ): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: `Revision received — ${p.paperCode}`,
      recipientName: name,
      paragraphs: [
        `We have received version ${p.versionNumber} of your manuscript together with your response letter. The editors will determine whether a further review round is required.`,
      ],
      highlights: [
        { label: 'Manuscript ID', value: p.paperCode },
        { label: 'Title', value: p.title },
      ],
      button: { label: 'Track your submission', url: portalUrl(`/author/papers/${p.paperId}`) },
    });
  },

  paperPublished(
    to: string,
    name: string,
    p: { title: string; doi?: string | null; archiveUrl: string },
  ): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: 'Your article has been published',
      recipientName: name,
      heading: 'Congratulations — your article is now live',
      paragraphs: ['Your article has been published in our open-access archive.'],
      highlights: [
        { label: 'Title', value: p.title },
        ...(p.doi ? [{ label: 'DOI', value: p.doi }] : []),
      ],
      button: { label: 'View published article', url: p.archiveUrl },
    });
  },

  issueReleased(
    to: string,
    name: string,
    p: {
      title: string;
      journalName: string;
      volume: number;
      issue: number;
      doi?: string | null;
      articleUrl: string;
    },
  ): Promise<EmailSendResult> {
    return dispatch(
      to,
      {
        subject: `Your article is published in Volume ${p.volume}, Issue ${p.issue}`,
        recipientName: name,
        heading: 'Your issue has been released',
        paragraphs: [
          `The issue containing your article has been released by ${p.journalName}. Anyone can now read it in our open-access archive.`,
        ],
        highlights: [
          { label: 'Title', value: p.title },
          { label: 'Published in', value: `Volume ${p.volume}, Issue ${p.issue}` },
          ...(p.doi ? [{ label: 'DOI', value: p.doi }] : []),
        ],
        button: { label: 'View published article', url: p.articleUrl },
      },
      // Multi-journal support (AGENTS.md §3.6, chunk 2): the header/footer branding must also be this
      // released issue's own journal, never the default/env one — same override already used for a
      // conference paper's e-mail.
      p.journalName,
    );
  },

  /** A conference paper's decision, sent only after the chair's batch release (C3c). Says "conference", not
   * "journal"; carries the outcome and the decision letter only — never a reviewer identity or confidential
   * comments, which the linked portal page itself never exposes either (AGENTS.md §3.5). */
  conferenceDecision(
    to: string,
    name: string,
    p: {
      paperCode: string;
      title: string;
      conferenceName: string;
      outcome: 'ACCEPT' | 'REJECT';
      letter: string;
      paperId: string;
    },
  ): Promise<EmailSendResult> {
    const decisionLabel = p.outcome === 'ACCEPT' ? 'Accepted' : 'Rejected';
    return dispatch(
      to,
      {
        subject: `Conference decision — ${p.paperCode}: ${decisionLabel}`,
        recipientName: name,
        heading: 'Conference editorial decision',
        paragraphs: [
          'A decision has been made on your submission following peer review by the Program Committee.',
        ],
        highlights: [
          { label: 'Manuscript ID', value: p.paperCode },
          { label: 'Title', value: p.title },
          { label: 'Decision', value: decisionLabel },
        ],
        quote: p.letter,
        button: { label: 'View your submission', url: portalUrl(`/author/papers/${p.paperId}`) },
      },
      p.conferenceName,
    );
  },

  withdrawalResolved(
    to: string,
    name: string,
    p: {
      paperCode: string;
      title: string;
      approved: boolean;
      note?: string | null;
      paperId: string;
      /** Set for a CONFERENCE paper: used as the e-mail's brand name instead of the journal's. */
      conferenceName?: string;
    },
  ): Promise<EmailSendResult> {
    return dispatch(
      to,
      {
        subject: `Withdrawal request ${p.approved ? 'approved' : 'declined'} — ${p.paperCode}`,
        recipientName: name,
        paragraphs: [
          p.approved
            ? 'Your withdrawal request has been approved and the manuscript has been withdrawn from the editorial process.'
            : 'The editors have declined your withdrawal request; your manuscript remains in the editorial process.',
        ],
        highlights: [
          { label: 'Manuscript ID', value: p.paperCode },
          { label: 'Title', value: p.title },
        ],
        ...(p.note ? { quote: p.note } : {}),
        button: { label: 'View submission', url: portalUrl(`/author/papers/${p.paperId}`) },
      },
      p.conferenceName,
    );
  },

  /** Polish batch 1, item 2: sent to the account address after a signed-in password change. */
  passwordChanged(to: string, name: string): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: 'Your password was changed',
      recipientName: name,
      heading: 'Password changed',
      paragraphs: [
        'The password for your account was just changed.',
        'If you made this change, no further action is needed. If you did NOT make this change, your account may be compromised — contact the editorial office immediately.',
      ],
    });
  },

  /** Sent to the OLD address the moment a signed-in e-mail change is requested (never reveals whether the new address is already taken). */
  emailChangeRequestedOldAddress(
    to: string,
    name: string,
    requestedNewEmail: string,
  ): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: 'A change to your account e-mail address was requested',
      recipientName: name,
      heading: 'E-mail change requested',
      paragraphs: [
        `A request was made to change your account's e-mail address to ${requestedNewEmail}.`,
        'This address stays in effect, and nothing changes, until that new address is verified. If you did NOT request this, contact the editorial office immediately.',
      ],
    });
  },

  /** Sent to the NEW address with the single-use verification link that completes the change. */
  emailChangeVerifyNewAddress(
    to: string,
    name: string,
    verifyUrl: string,
  ): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: 'Confirm your new e-mail address',
      recipientName: name,
      heading: 'Confirm your new e-mail address',
      paragraphs: [
        'Click below to confirm this address as your new account e-mail. This link expires in 1 hour and can only be used once.',
      ],
      button: { label: 'Confirm e-mail address', url: verifyUrl },
      footnote: 'If you did not request this change, you can safely ignore this message.',
    });
  },

  /** Anti-enumeration (security review, area B): sent to the REAL owner when someone submits the
   * public registration form with their already-registered e-mail address. The prober never learns
   * the address is taken — the registration endpoint returns the same success response either way. */
  registrationAttemptedExistingAccount(to: string, name: string): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: 'Someone tried to register using your e-mail address',
      recipientName: name,
      heading: 'An account already exists',
      paragraphs: [
        'Someone just tried to create a new author account using this e-mail address, which already has an account with us.',
        'If this was you, you already have an account — use the sign-in page, or reset your password if you have forgotten it. If it was not you, no account was created and you can safely ignore this message.',
      ],
    });
  },

  /** Sent to the OLD address once the change has actually completed. */
  emailChangeCompletedOldAddress(
    to: string,
    name: string,
    newEmail: string,
  ): Promise<EmailSendResult> {
    return dispatch(to, {
      subject: 'Your account e-mail address was changed',
      recipientName: name,
      heading: 'E-mail address changed',
      paragraphs: [
        `Your account's e-mail address has been changed to ${newEmail}. You will no longer receive notifications at this address.`,
        'If you did NOT make this change, contact the editorial office immediately.',
      ],
    });
  },
};
