import type { AppBindings } from "../../env";

export function workspaceSettingsUrl(
  env: Pick<AppBindings, "BETTER_AUTH_URL">,
  workspace: { slug: string } | undefined,
  page: "api-tokens" | "webhooks"
): string {
  const baseUrl = env.BETTER_AUTH_URL?.replace(/\/+$/, "") ?? "";
  if (!workspace) return `${baseUrl}/workspaces`;
  return `${baseUrl}/w/${workspace.slug}/settings/${page}`;
}
