import { DEFAULT_EMAIL_FROM } from "./from";
import type { EmailMessage, EmailSendResult, EmailService } from "./types";

export class ConsoleEmailService implements EmailService {
  private readonly defaultFrom: string;

  constructor(defaultFrom: string = DEFAULT_EMAIL_FROM) {
    this.defaultFrom = defaultFrom;
  }

  send(message: EmailMessage): Promise<EmailSendResult> {
    const to = Array.isArray(message.to) ? message.to.join(", ") : message.to;
    const preview = message.text ? message.text.slice(0, 200) : "(no text content)";

    console.log(
      [
        "",
        "=".repeat(60),
        "[DEV EMAIL] This is a dev-only fallback — no email was sent",
        "=".repeat(60),
        `  To:      ${to}`,
        `  From:    ${message.from ?? this.defaultFrom}`,
        `  Subject: ${message.subject}`,
        `  Preview: ${preview}`,
        "=".repeat(60),
        "",
      ].join("\n")
    );

    return Promise.resolve({ id: `console-${Date.now()}` });
  }
}
