import { logWarning } from "../log-path";
import { ConsoleEmailService } from "./console";
import { DEFAULT_EMAIL_FROM, resolveEmailFrom } from "./from";
import { ResendEmailService } from "./resend";
import type { EmailService } from "./types";

export function createEmailService(env: {
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}): EmailService {
  const defaultFrom = resolveEmailFrom(env);
  if (env.RESEND_API_KEY) {
    if (!env.EMAIL_FROM?.trim()) {
      logWarning(
        `[Email] RESEND_API_KEY is set but EMAIL_FROM is not configured. Emails will use '${DEFAULT_EMAIL_FROM}' which will likely be rejected by Resend.`,
        {}
      );
    }
    return new ResendEmailService(env.RESEND_API_KEY, defaultFrom);
  }
  return new ConsoleEmailService(defaultFrom);
}

export { ConsoleEmailService } from "./console";
export { ResendEmailService } from "./resend";
export type { EmailMessage, EmailSendResult, EmailService } from "./types";
