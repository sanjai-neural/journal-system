import { env } from '../../config/env.js';
import { errorMessage } from '../../utils/error-message.js';
import { ConsoleEmailAdapter } from './adapters/console.adapter.js';
import { MemoryEmailAdapter } from './adapters/memory.adapter.js';
import { SmtpEmailAdapter } from './adapters/smtp.adapter.js';
import { FileEmailAdapter } from './adapters/file.adapter.js';
import { EmailMessage, EmailProvider, EmailSendResult } from './email.types.js';
import { generateVerificationEmail } from './templates/verification.template.js';
import { generateEvaluatorInvitationEmail } from './templates/evaluator-invitation.template.js';
import { generatePasswordResetEmail } from './templates/password-reset.template.js';

export class EmailService {
  private static instance: EmailService;
  private provider: EmailProvider;

  private constructor() {
    this.provider = this.resolveProvider();
  }

  public static getInstance(): EmailService {
    if (!EmailService.instance) {
      EmailService.instance = new EmailService();
    }
    return EmailService.instance;
  }

  /**
   * Resets singleton provider (useful for testing or dynamic provider injection).
   */
  public setProvider(provider: EmailProvider): void {
    this.provider = provider;
  }

  /**
   * Returns current underlying provider (for test inspection).
   */
  public getProvider(): EmailProvider {
    return this.provider;
  }

  private resolveProvider(): EmailProvider {
    // 1. In test environment use the in-memory adapter, except when the end-to-end harness explicitly
    //    selects the file outbox (EMAIL_PROVIDER=file) so a browser test can read real e-mails.
    if (env.NODE_ENV === 'test') {
      return env.EMAIL_PROVIDER === 'file'
        ? new FileEmailAdapter(env.EMAIL_OUTBOX_DIR)
        : new MemoryEmailAdapter();
    }

    // 2. In production, strictly reject console and memory providers
    if (env.NODE_ENV === 'production') {
      if (env.EMAIL_PROVIDER !== 'smtp') {
        throw new Error(
          'Security violation: Production environment requires SMTP email provider. Console and memory providers are strictly prohibited.',
        );
      }
      return new SmtpEmailAdapter({
        host: env.SMTP_HOST!,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        auth:
          env.SMTP_USER && env.SMTP_PASS ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      });
    }

    // 3. Development environment: console (default), memory, file outbox (E2E), or smtp
    if (env.EMAIL_PROVIDER === 'memory') {
      return new MemoryEmailAdapter();
    }
    if (env.EMAIL_PROVIDER === 'file') {
      return new FileEmailAdapter(env.EMAIL_OUTBOX_DIR);
    }
    if (env.EMAIL_PROVIDER === 'smtp' && env.SMTP_HOST) {
      return new SmtpEmailAdapter({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        auth:
          env.SMTP_USER && env.SMTP_PASS ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
      });
    }

    return new ConsoleEmailAdapter();
  }

  /**
   * Dispatches a verification email to an author with a single-use token.
   * Constructs URL strictly using trusted FRONTEND_URL configuration.
   */
  public async sendVerificationEmail(
    to: string,
    authorName: string,
    rawToken: string,
  ): Promise<EmailSendResult> {
    const verificationUrl = `${env.FRONTEND_URL}/verify-email?token=${encodeURIComponent(rawToken)}`;

    const { subject, html, text } = generateVerificationEmail({
      authorName,
      verificationUrl,
      journalName: env.JOURNAL_NAME,
      supportEmail: env.SUPPORT_EMAIL,
      expiryHours: 24,
    });

    const message: EmailMessage = {
      to,
      subject,
      html,
      text,
      fromName: env.EMAIL_FROM_NAME,
      fromAddress: env.EMAIL_FROM_ADDRESS,
    };

    return this.sendMail(message);
  }

  /**
   * Dispatches an evaluator invitation email with a cryptographically secure token.
   * Constructs URL strictly using trusted FRONTEND_URL configuration.
   */
  public async sendEvaluatorInvitationEmail(
    to: string,
    evaluatorName: string,
    rawToken: string,
    personalMessage?: string,
  ): Promise<EmailSendResult> {
    const invitationUrl = `${env.FRONTEND_URL}/evaluator/accept-invitation?token=${encodeURIComponent(rawToken)}`;

    const { subject, html, text } = generateEvaluatorInvitationEmail({
      evaluatorName,
      personalMessage,
      invitationUrl,
      journalName: env.JOURNAL_NAME,
      supportEmail: env.SUPPORT_EMAIL,
      expiryDays: 7,
    });

    const message: EmailMessage = {
      to,
      subject,
      html,
      text,
      fromName: env.EMAIL_FROM_NAME,
      fromAddress: env.EMAIL_FROM_ADDRESS,
    };

    return this.sendMail(message);
  }

  /**
   * Dispatches a password reset email with a cryptographically secure token.
   * Constructs URL strictly using trusted FRONTEND_URL configuration.
   */
  public async sendPasswordResetEmail(
    to: string,
    userName: string,
    rawToken: string,
  ): Promise<EmailSendResult> {
    const resetUrl = `${env.FRONTEND_URL}/reset-password?token=${encodeURIComponent(rawToken)}`;

    const { subject, html, text } = generatePasswordResetEmail({
      userName,
      resetUrl,
      journalName: env.JOURNAL_NAME,
      supportEmail: env.SUPPORT_EMAIL,
      expiryMinutes: 60,
    });

    const message: EmailMessage = {
      to,
      subject,
      html,
      text,
      fromName: env.EMAIL_FROM_NAME,
      fromAddress: env.EMAIL_FROM_ADDRESS,
    };

    return this.sendMail(message);
  }

  /**
   * Core dispatcher sending email through the resolved strategy.
   */
  public async sendMail(message: EmailMessage): Promise<EmailSendResult> {
    try {
      return await this.provider.sendMail(message);
    } catch (err: unknown) {
      console.error('❌ Email dispatch exception:', errorMessage(err, String(err)));
      return {
        success: false,
        error: errorMessage(err, 'Failed to dispatch email.'),
      };
    }
  }
}

export const emailService = EmailService.getInstance();
