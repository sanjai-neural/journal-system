export interface GenericEmailContent {
  subject: string;
  recipientName: string;
  /** Short heading shown above the greeting. */
  heading?: string;
  paragraphs: string[];
  /** Key/value facts rendered as a compact table (e.g. paper code, deadline). */
  highlights?: Array<{ label: string; value: string }>;
  button?: { label: string; url: string };
  /** Verbatim block (e.g. an editorial decision letter) rendered in a quoted panel. */
  quote?: string;
  footnote?: string;
}

export interface GenericEmailContext {
  journalName: string;
  supportEmail: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const nl2br = (value: string): string => escapeHtml(value).replace(/\r?\n/g, '<br>');

/**
 * Renders a consistent, responsive HTML + plain-text email. Every interpolated value is escaped;
 * only the button URL (always built from the trusted FRONTEND_URL by callers) is emitted verbatim.
 */
export function renderGenericEmail(
  content: GenericEmailContent,
  ctx: GenericEmailContext,
): { subject: string; html: string; text: string } {
  const year = new Date().getFullYear();
  const journal = escapeHtml(ctx.journalName);

  const highlightsHtml =
    content.highlights && content.highlights.length > 0
      ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px;">${content.highlights
          .map(
            (h) =>
              `<tr><td style="padding:6px 12px 6px 0;color:#64748b;white-space:nowrap;vertical-align:top;">${escapeHtml(h.label)}</td><td style="padding:6px 0;color:#0f172a;font-weight:600;">${escapeHtml(h.value)}</td></tr>`,
          )
          .join('')}</table>`
      : '';

  const quoteHtml = content.quote
    ? `<blockquote style="margin:16px 0;padding:12px 16px;background:#f8fafc;border-left:4px solid #0f172a;color:#1e293b;font-size:14px;">${nl2br(content.quote)}</blockquote>`
    : '';

  const buttonHtml = content.button
    ? `<div style="text-align:center;margin:28px 0;"><a href="${escapeHtml(content.button.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#0f172a;color:#ffffff;font-weight:600;text-decoration:none;padding:12px 28px;border-radius:6px;">${escapeHtml(content.button.label)}</a></div><p style="font-size:12px;color:#64748b;word-break:break-all;">If the button does not work, copy this link into your browser:<br>${escapeHtml(content.button.url)}</p>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(content.subject)}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;line-height:1.6;color:#1e293b;background-color:#f8fafc;margin:0;padding:24px;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:32px;">
    <div style="border-bottom:2px solid #0f172a;padding-bottom:14px;margin-bottom:22px;font-size:20px;font-weight:700;color:#0f172a;">${journal}</div>
    ${content.heading ? `<h2 style="margin:0 0 14px;font-size:18px;color:#0f172a;">${escapeHtml(content.heading)}</h2>` : ''}
    <p>Dear ${escapeHtml(content.recipientName)},</p>
    ${content.paragraphs.map((p) => `<p>${nl2br(p)}</p>`).join('\n    ')}
    ${highlightsHtml}
    ${quoteHtml}
    ${buttonHtml}
    ${content.footnote ? `<p style="font-size:13px;color:#475569;">${nl2br(content.footnote)}</p>` : ''}
    <div style="margin-top:28px;padding-top:14px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
      <p>Questions? Contact the editorial office at <a href="mailto:${escapeHtml(ctx.supportEmail)}">${escapeHtml(ctx.supportEmail)}</a>.</p>
      <p>&copy; ${year} ${journal}. All rights reserved.</p>
    </div>
  </div>
</body>
</html>`;

  const textParts: string[] = [`Dear ${content.recipientName},`, ''];
  for (const p of content.paragraphs) textParts.push(p, '');
  if (content.highlights && content.highlights.length > 0) {
    for (const h of content.highlights) textParts.push(`${h.label}: ${h.value}`);
    textParts.push('');
  }
  if (content.quote) {
    textParts.push(...content.quote.split(/\r?\n/).map((line) => `> ${line}`), '');
  }
  if (content.button) textParts.push(`${content.button.label}: ${content.button.url}`, '');
  if (content.footnote) textParts.push(content.footnote, '');
  textParts.push(
    `Questions? Contact the editorial office at ${ctx.supportEmail}.`,
    `© ${year} ${ctx.journalName}. All rights reserved.`,
  );

  return { subject: content.subject, html, text: textParts.join('\n') };
}
