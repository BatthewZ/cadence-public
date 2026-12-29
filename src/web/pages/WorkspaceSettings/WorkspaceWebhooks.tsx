import { Container, Stack } from "@/web/components/layout";
import { Alert, Text } from "@/web/components/ui";
import { Breadcrumbs } from "@/web/components/ui/Breadcrumbs";
import { WebhookDetail } from "@/web/components/webhooks/WebhookDetail";
import { WebhookList } from "@/web/components/webhooks/WebhookList";
import { WebhookListHeader } from "@/web/components/webhooks/WebhookListHeader";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useWorkspacePermissions } from "@/web/hooks/use-permissions";
import { useWebhooks } from "@/web/hooks/use-webhooks";

import { AdminOnlyNotice } from "./components/AdminOnlyNotice";
import { SettingsNav } from "./SettingsNav";

export default function WorkspaceWebhooks() {
  const {
    workspace,
    projects,
    projectsStatus,
    retryProjects,
    error: workspaceError,
  } = useWorkspace();
  useDocumentTitle(`${workspace.name} — Webhooks`);
  const { canManageWorkspace, isResolved: roleResolved } = useWorkspacePermissions();
  const webhooks = useWebhooks(
    { kind: "workspace", id: workspace.id, projects, projectsStatus, retryProjects },
    { canManage: canManageWorkspace }
  );

  const roleUnavailable = !roleResolved && workspaceError !== null;
  const mayHaveList = canManageWorkspace || (!roleResolved && !roleUnavailable);
  const settingsPath = `/w/${workspace.slug}/settings`;

  return (
    <Container size="lg">
      <Stack gap="r3" className="py-r2">
        <Breadcrumbs>
          <Breadcrumbs.Item href={`/w/${workspace.slug}/dashboard`}>
            {workspace.name}
          </Breadcrumbs.Item>
          <Breadcrumbs.Item href={settingsPath}>Settings</Breadcrumbs.Item>
          {webhooks.selectedId ? (
            <Breadcrumbs.Item>
              <button
                type="button"
                className="breadcrumbs__link cursor-pointer"
                onClick={() => webhooks.select(null)}
              >
                Webhooks
              </button>
            </Breadcrumbs.Item>
          ) : (
            <Breadcrumbs.Item current>Webhooks</Breadcrumbs.Item>
          )}
          {webhooks.selectedId && (
            <Breadcrumbs.Item current>{webhooks.detail.webhook?.name ?? "Detail"}</Breadcrumbs.Item>
          )}
        </Breadcrumbs>
        <Text variant="h3">Workspace Settings</Text>
        <SettingsNav basePath={settingsPath} />

        {webhooks.selectedId ? (
          <WebhookDetail webhooks={webhooks} />
        ) : (
          <>
            <WebhookListHeader
              webhooks={webhooks}
              title="Webhooks"
              description="Receive HTTP callbacks when events happen in your workspace."
            />

            <AdminOnlyNotice>
              Only workspace owners and admins can create or manage webhooks. Ask a workspace admin
              if you need a webhook for this workspace.
            </AdminOnlyNotice>

            {roleUnavailable && (
              <Alert variant="error">
                {workspaceError || "Failed to load workspace permissions."}
              </Alert>
            )}

            {mayHaveList && (
              <WebhookList
                webhooks={webhooks}
                emptyDescription="Create a webhook to start receiving event notifications via HTTP callbacks."
              />
            )}
          </>
        )}
      </Stack>
    </Container>
  );
}
