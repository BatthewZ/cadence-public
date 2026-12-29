import { DEFAULT_EMAIL_FROM } from "./from";
import type { EmailMessage, EmailSendResult, EmailService } from "./types";

const RESEND_API_URL = "https://api.resend.com/emails";

export class ResendEmailService implements EmailService {
  private readonly apiKey: string;
  private readonly defaultFrom: string;

  constructor(apiKey: string, defaultFrom: string = DEFAULT_EMAIL_FROM) {
    this.apiKey = apiKey;
    this.defaultFrom = defaultFrom;
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const response = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: Array.isArray(message.to) ? message.to : [message.to],
        from: message.from ?? this.defaultFrom,
        subject: message.subject,
        html: message.html,
        text: message.text,
        reply_to: message.replyTo,
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Resend API error (${response.status} ${response.statusText}): ${body}`);
    }

    const data: { id: string } = await response.json();
    return { id: data.id };
  }
}
