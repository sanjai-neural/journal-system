export interface VerificationEmailTemplateProps {
  authorName: string;
  verificationUrl: string;
  journalName: string;
  supportEmail: string;
  expiryHours?: number;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function generateVerificationEmail(props: VerificationEmailTemplateProps): {
  subject: string;
  html: string;
  text: string;
} {
  const safeName = escapeHtml(props.authorName.trim());
  const safeJournal = escapeHtml(props.journalName.trim());
  const safeUrl = props.verificationUrl.trim();
  const safeSupport = escapeHtml(props.supportEmail.trim());
  const expiryHours = props.expiryHours || 24;

  const subject = `Verify Your Author Account — ${props.journalName}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Verify Your Author Account</title>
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
    <p>Thank you for registering an author account with <strong>${safeJournal}</strong>. To complete your registration and activate your manuscript submission privileges, please verify your email address by clicking the button below:</p>
    <div class="btn-container">
      <a href="${safeUrl}" class="btn" target="_blank" rel="noopener noreferrer">Verify Email Address</a>
    </div>
    <p>This verification link is valid for <strong>${expiryHours} hours</strong>. If the button above does not work, please copy and paste the following URL into your browser:</p>
    <p class="url-fallback">${safeUrl}</p>
    <p>If you did not create this account, no further action is required; the link will expire automatically.</p>
    <p>For assistance, please contact the editorial office at <a href="mailto:${safeSupport}">${safeSupport}</a>.</p>
    <div class="footer">
      <p>&copy; ${new Date().getFullYear()} ${safeJournal}. All rights reserved.<br>Scholarly Editorial Office &bull; Confidential Peer-Review System</p>
    </div>
  </div>
</body>
</html>`;

  const text = `${props.journalName}
==================================================

Dear ${props.authorName},

Thank you for registering an author account with ${props.journalName}. To complete your registration and activate your manuscript submission privileges, please verify your email address using the link below:

${safeUrl}

This verification link is valid for ${expiryHours} hours.

If you did not create this account, please disregard this email.

For assistance, please contact the editorial office at ${props.supportEmail}.

--------------------------------------------------
${props.journalName} Editorial Office
Confidential Peer-Review & Publication Management System
`;

  return { subject, html, text };
}
