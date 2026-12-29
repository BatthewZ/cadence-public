import { useNavigate } from "react-router-dom";

import { Container, Stack } from "@/web/components/layout";
import { OfflineUnavailable } from "@/web/components/sync/OfflineUnavailable";
import { Alert, Spinner, Tabs, Text } from "@/web/components/ui";
import { QueryErrorRetry } from "@/web/components/ui/QueryErrorRetry";
import { useToast } from "@/web/components/ui/ToastContext";
import { useProject } from "@/web/contexts/ProjectContext";
import { useDocumentTitle } from "@/web/hooks/use-document-title";
import { useProjectPermissions } from "@/web/hooks/use-permissions";

import { AppearanceTab } from "./components/AppearanceTab";
import { GeneralTab } from "./components/GeneralTab";
import { MembersTab } from "./components/MembersTab";
import { TaskGroupsTab } from "./components/TaskGroupsTab";
import { WebhooksTab } from "./components/WebhooksTab";

export default function ProjectSettings() {
  const { project, refetch } = useProject();
  useDocumentTitle(`${project.name} — Settings`);
  const { isProjectAdmin, isResolved, rosterStatus, retryRoster } = useProjectPermissions(
    project.id
  );
  const { toast } = useToast();
  const navigate = useNavigate();
  const projectId = project?.id ?? "";

  if (!isResolved) {
    return (
      <Container size="md">
        {rosterStatus === "failed" ? (
          <QueryErrorRetry message="Your role in this project didn't load." onRetry={retryRoster} />
        ) : rosterStatus === "offline" ? (
          <OfflineUnavailable what="This project's settings page" />
        ) : (
          <Stack gap="r3" className="items-center py-r5">
            <Spinner size="lg" />
          </Stack>
        )}
      </Container>
    );
  }

  if (!isProjectAdmin) {
    return (
      <Container size="md">
        <Stack gap="r3" className="py-r2">
          <Alert variant="info">You do not have permission to manage project settings.</Alert>
        </Stack>
      </Container>
    );
  }

  const canEditTheme = isProjectAdmin;

  return (
    <Container size="md">
      <Stack gap="r3" className="py-r2">
        <Text variant="h3">Project Settings</Text>

        <Tabs defaultValue="general" variant="underline">
          <Tabs.List>
            <Tabs.Tab value="general">General</Tabs.Tab>
            <Tabs.Tab value="members">Members</Tabs.Tab>
            <Tabs.Tab value="taskgroups">Task Groups</Tabs.Tab>
            <Tabs.Tab value="webhooks">Webhooks</Tabs.Tab>
            {canEditTheme && <Tabs.Tab value="appearance">Appearance</Tabs.Tab>}
          </Tabs.List>

          <Tabs.Panel value="general">
            <Stack gap="r3" className="pt-r3">
              <GeneralTab project={project} toast={toast} navigate={navigate} />
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="members">
            <Stack gap="r3" className="pt-r3">
              <MembersTab projectId={projectId} project={project} refetch={refetch} toast={toast} />
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="taskgroups">
            <Stack gap="r3" className="pt-r3">
              <TaskGroupsTab toast={toast} />
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="webhooks">
            <Stack gap="r3" className="pt-r3">
              <WebhooksTab projectId={projectId} />
            </Stack>
          </Tabs.Panel>

          {canEditTheme && (
            <Tabs.Panel value="appearance">
              <Stack gap="r3" className="pt-r3">
                <AppearanceTab project={project} toast={toast} />
              </Stack>
            </Tabs.Panel>
          )}
        </Tabs>
      </Stack>
    </Container>
  );
}
