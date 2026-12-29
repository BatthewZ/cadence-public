import type { WebhookOwner, WebhookRow } from "@/web/hooks/use-webhooks";

export function limitedToProject(
  owner: WebhookOwner,
  webhook: WebhookRow
): { name: string | undefined } | null {
  if (owner.kind === "project" || !webhook.projectId) return null;
  return { name: owner.projects.find((project) => project.id === webhook.projectId)?.name };
}
