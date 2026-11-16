import { EmailMessage, EmailProvider, EmailSendResult } from '../email.types.js';

export class ConsoleEmailAdapter implements EmailProvider {
  public readonly name = 'console';

  public async sendMail(message: EmailMessage): Promise<EmailSendResult> {
    const timestamp = new Date().toISOString();
    console.log('\n================== [DEVELOPMENT EMAIL DISPATCH] ==================');
    console.log(`⏰ Time:     ${timestamp}`);
    console.log(
      `📤 From:     ${message.fromName || 'Journal'} <${message.fromAddress || 'noreply@journal.org'}>`,
    );
    console.log(`📥 To:       ${message.to}`);
    console.log(`📌 Subject:  ${message.subject}`);
    console.log('--------------------------- Plaintext ---------------------------');
    console.log(message.text.trim());
    console.log('==================================================================\n');

    return {
      success: true,
      messageId: `console-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    };
  }
}
