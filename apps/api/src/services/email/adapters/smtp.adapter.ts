import nodemailer, { Transporter } from 'nodemailer';
import { errorMessage } from '../../../utils/error-message.js';
import { EmailMessage, EmailProvider, EmailSendResult } from '../email.types.js';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  auth?: {
    user: string;
    pass: string;
  };
}

export class SmtpEmailAdapter implements EmailProvider {
  public readonly name = 'smtp';
  private transporter: Transporter;

  constructor(config: SmtpConfig) {
    this.transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.auth?.user && config.auth?.pass ? config.auth : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
    });
  }

  public async sendMail(message: EmailMessage): Promise<EmailSendResult> {
    try {
      const from = message.fromName
        ? `"${message.fromName.replace(/"/g, '')}" <${message.fromAddress}>`
        : message.fromAddress;

      const info = await this.transporter.sendMail({
        from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
      });

      return {
        success: true,
        messageId: info.messageId,
      };
    } catch (err: unknown) {
      console.error('❌ SMTP email delivery failed:', errorMessage(err, String(err)));
      return {
        success: false,
        error: errorMessage(err, 'SMTP delivery exception occurred.'),
      };
    }
  }

  public async verifyConnection(): Promise<boolean> {
    try {
      await this.transporter.verify();
      return true;
    } catch {
      return false;
    }
  }
}
