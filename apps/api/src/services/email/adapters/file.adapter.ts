import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EmailMessage, EmailProvider, EmailSendResult } from '../email.types.js';

/**
 * Development / end-to-end test adapter: persists every outbound message as a JSON file so that
 * automated browsers (Playwright) can read verification and invitation links exactly as a human
 * would from an inbox. Never selectable in production (see EmailService.resolveProvider).
 */
export class FileEmailAdapter implements EmailProvider {
  public readonly name = 'file';

  constructor(private readonly outboxDir: string) {}

  public async sendMail(message: EmailMessage): Promise<EmailSendResult> {
    await fs.promises.mkdir(this.outboxDir, { recursive: true });
    const id = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const file = path.join(this.outboxDir, `${id}.json`);
    await fs.promises.writeFile(
      file,
      JSON.stringify({ id, createdAt: new Date().toISOString(), ...message }, null, 2),
      'utf8',
    );
    return { success: true, messageId: `file-${id}` };
  }
}
