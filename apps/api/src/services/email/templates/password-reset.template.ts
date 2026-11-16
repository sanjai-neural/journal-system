export interface PasswordResetEmailTemplateProps {
  userName: string;
  resetUrl: string;
  journalName: string;
  supportEmail: string;
  expiryMinutes?: number;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function generatePasswordResetEmail(props: PasswordResetEmailTemplateProps): {
  subject: string;
  html: string;
  text: string;
} {
  const safeName = escapeHtml(props.userName.trim());
  const safeJournal = escapeHtml(props.journalName.trim());
  const safeUrl = props.resetUrl.trim();
  const safeSupport = escapeHtml(props.supportEmail.trim());
  const expiryMinutes = props.expiryMinutes || 60;

  const subject = `Reset Your Password — ${props.journalName}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset Your Password</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; line-height: 1.6; color: #1e293b; background-color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 600px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 36px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05); }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 24px; }
    .logo { font-size: 20px; font-weight: 700; color: #0f172a; letter-spacing: -0.5px; }
    .btn-container { text-align: center; margin: 32px 0; }
    .btn { display: inline-block; background-color: #0f172a; color: #ffffff !important; font-weight: 600; text-decoration: none; padding: 12px 28px; border-radius: 6px; }
    .url-fallback { word-break: break-all; color: #2563eb; background: #f1f5f9; padding: 12px; border-radius: 4px; font-family: monospace; font-size: 13px; }
    .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; }
    .warning { background: #fffbeb; border-left: 4px solid #f59e0b; padding: 12px 16px; margin: 20px 0; font-size: 13px; color: #92400e; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div class="logo">${safeJournal}</div>
    </div>
    <p>Dear ${safeName},</p>
    <p>We received a request to reset the password for your account at <strong>${safeJournal}</strong>.</p>
    <div class="btn-container">
      <a href="${safeUrl}" class="btn" target="_blank" rel="noopener noreferrer">Reset Password</a>
    </div>
    <p>This password reset link is valid for <strong>${expiryMinutes} minutes</strong>. If the button above does not work, please copy and paste the following URL into your browser:</p>
    <p class="url-fallback">${safeUrl}</p>
    <div class="warning">
      <strong>Security Notice:</strong> If you did not request this password reset, please ignore this email or contact support if you suspect unauthorized activity. Your existing password will remain secure until a new one is set.
    </div>
    <p>If you need assistance, please contact us at <a href="mailto:${safeSupport}">${safeSupport}</a>.</p>
    <div class="footer">
      <p>&copy; ${new Date().getFullYear()} ${safeJournal}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>`;

  const text = `Dear ${props.userName.trim()},

We received a request to reset the password for your account at ${props.journalName}.

To reset your password, please visit the following link within ${expiryMinutes} minutes:

${props.resetUrl}

Security Notice: If you did not request this password reset, please ignore this email. Your existing password will remain secure until a new one is set.

If you need assistance, please contact us at ${props.supportEmail}.

© ${new Date().getFullYear()} ${props.journalName}. All rights reserved.`;

  return { subject, html, text };
}

