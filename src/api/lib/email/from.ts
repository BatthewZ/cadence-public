export const DEFAULT_EMAIL_FROM = "noreply@example.com";

export function resolveEmailFrom(env: { EMAIL_FROM?: string }): string {
  return env.EMAIL_FROM?.trim() || DEFAULT_EMAIL_FROM;
}
