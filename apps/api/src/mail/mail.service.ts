import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.js';

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Email sending.
 *
 * Brevo's HTTP API is used rather than SMTP because Render's free tier blocks
 * outbound SMTP ports. Until a Brevo key is configured, development logs the
 * message instead of sending it, so sign-in with a one-time code can be tested
 * end to end with no third-party account.
 *
 * In production a missing key is an error, not a silent fallback: a dropped
 * one-time code would lock a real user out of their own business.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService<Env, true>) {}

  async send(input: SendEmailInput): Promise<void> {
    const apiKey = this.config.get('BREVO_API_KEY', { infer: true });
    const isProd = this.config.get('NODE_ENV', { infer: true }) === 'production';

    if (!apiKey) {
      if (isProd) {
        throw new Error('BREVO_API_KEY is not configured, so email cannot be sent.');
      }
      // Development fallback. Deliberately logs the body so a one-time code
      // can be read from the console.
      this.logger.warn(
        `[email not sent: no BREVO_API_KEY]\n  to: ${input.to}\n  subject: ${input.subject}\n  ${input.text}`,
      );
      return;
    }

    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: this.config.get('EMAIL_FROM_ADDRESS', { infer: true }) ?? 'no-reply@paysora.app',
          name: this.config.get('EMAIL_FROM_NAME', { infer: true }) ?? 'Paysora',
        },
        to: [{ email: input.to }],
        subject: input.subject,
        textContent: input.text,
        ...(input.html === undefined ? {} : { htmlContent: input.html }),
      }),
    });

    if (!response.ok) {
      // The body may echo the recipient address, so it is not logged verbatim.
      throw new Error(`Brevo rejected the message (HTTP ${String(response.status)})`);
    }
  }
}
