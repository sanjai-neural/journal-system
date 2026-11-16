export interface EvaluatorInvitationEmailTemplateProps {
  evaluatorName: string;
  invitationUrl: string;
  /** Optional note from the inviting editor (escaped before rendering). */
  personalMessage?: string;
  journalName: string;
  supportEmail: string;
  expiryDays?: number;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function generateEvaluatorInvitationEmail(props: EvaluatorInvitationEmailTemplateProps): {
  subject: string;
  html: string;
  text: string;
} {
  const safeName = escapeHtml(props.evaluatorName.trim());
  const safeJournal = escapeHtml(props.journalName.trim());
  const safeUrl = props.invitationUrl.trim();
  const safeSupport = escapeHtml(props.supportEmail.trim());
  const expiryDays = props.expiryDays || 7;
  const personalMessage = props.personalMessage?.trim();
  const personalHtml = personalMessage
    ? `<blockquote style="margin:16px 0;padding:12px 16px;background:#f8fafc;border-left:4px solid #0f172a;">${escapeHtml(personalMessage).replace(/\r?\n/g, '<br>')}</blockquote>`
    : '';
  const personalText = personalMessage ? `\n"${personalMessage}"\n` : '';

  const subject = `Invitation to Join the Editorial Review Board — ${props.journalName}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Editorial Reviewer Invitation</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; background-color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 36px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05); }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 24px; }
    .logo { font-size: 20px; font-weight: 700; color: #0f172a; letter-spacing: -0.5px; }
    .btn-container { text-align: center; margin: 32px 0; }
    .btn { display: inline-block; background-color: #0f172a; color: #ffffff !important; font-weight: 600; text-decoration: none; padding: 12px 28px; border-radius: 6px; }
    .url-fallback { word-break: break-all; color: #2563eb; background: #f1f5f9; padding: 12px; border-radius: 4px; font-family: monospace; font-size: 13px; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div class="logo">${safeJournal}</div>
    </div>
    <p>Dear ${safeName},</p>
    <p>On behalf of the Editorial Board of <strong>${safeJournal}</strong>, we cordially invite you to join our peer review community as an expert Evaluator.</p>
    ${personalHtml}
    <p>To accept this invitation and activate your secure Evaluator account, please click the link below to set your account password:</p>
    <div class="btn-container">
      <a href="${safeUrl}" class="btn" target="_blank" rel="noopener noreferrer">Accept Reviewer Invitation</a>
    </div>
    <p>This invitation link is valid for <strong>${expiryDays} days</strong>. If the button above does not work, please copy and paste the following URL into your browser:</p>
    <p class="url-fallback">${safeUrl}</p>
    <p>Under our strict double-blind peer review policy, your identity and individual evaluations will remain strictly confidential from authors and co-evaluators.</p>
    <p>If you have any questions, please contact our editorial office at <a href="mailto:${safeSupport}">${safeSupport}</a>.</p>
    <div class="footer">
      <p>&copy; ${new Date().getFullYear()} ${safeJournal}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>`;

  const text = `Dear ${props.evaluatorName.trim()},

On behalf of the Editorial Board of ${props.journalName}, we cordially invite you to join our peer review community as an expert Evaluator.
${personalText}
To accept this invitation and activate your secure Evaluator account, please visit the following link within ${expiryDays} days:

${props.invitationUrl}

Under our strict double-blind peer review policy, your identity and individual evaluations will remain strictly confidential from authors and co-evaluators.

If you have any questions, please contact our editorial office at ${props.supportEmail}.

© ${new Date().getFullYear()} ${props.journalName}. All rights reserved.`;

  return { subject, html, text };
}

