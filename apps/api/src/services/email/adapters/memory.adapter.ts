import { EmailMessage, EmailProvider, EmailSendResult } from '../email.types.js';

export class MemoryEmailAdapter implements EmailProvider {
  public readonly name = 'memory';
  private sentMessages: EmailMessage[] = [];
  private shouldFailNext = false;

  public async sendMail(message: EmailMessage): Promise<EmailSendResult> {
    if (this.shouldFailNext) {
      this.shouldFailNext = false;
      return {
        success: false,
        error: 'Simulated email transport failure in MemoryEmailAdapter.',
      };
    }

    this.sentMessages.push({ ...message });

    return {
      success: true,
      messageId: `mem-${Date.now()}-${this.sentMessages.length}`,
    };
  }

  public getSentMessages(): EmailMessage[] {
    return [...this.sentMessages];
  }

  public getLastMessage(): EmailMessage | undefined {
    return this.sentMessages[this.sentMessages.length - 1];
  }

  public clear(): void {
    this.sentMessages = [];
    this.shouldFailNext = false;
  }

  public setFailNext(fail: boolean): void {
    this.shouldFailNext = fail;
  }
}
