import { Palette, RotateCcw } from "lucide-react";
import { useState } from "react";

import type { Theme } from "@/shared/types/theme";
import { Row, Stack } from "@/web/components/layout";
import { ThemeGrid } from "@/web/components/theme/ThemeGrid";
import { Button, Card, Text } from "@/web/components/ui";
import type { useToast } from "@/web/components/ui/ToastContext";
import type { useProject } from "@/web/contexts/ProjectContext";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { THEME_LABELS } from "@/web/lib/theme-constants";
import { editProject } from "@/web/lib/writes/projects";
import { useWrite } from "@/web/lib/writes/use-write";

export function AppearanceTab({
  project,
  toast,
}: {
  project: ReturnType<typeof useProject>["project"];
  toast: ReturnType<typeof useToast>["toast"];
}) {
  const { workspace } = useWorkspace();

  const edit = useWrite(editProject);
  const [themeSaving, setThemeSaving] = useState(false);

  async function updateTheme(theme: Theme | null) {
    setThemeSaving(true);
    const { status } = await edit({ project, fields: { theme } });
    setThemeSaving(false);
    if (status !== "refused") toast("Project theme updated.", { variant: "success" });
  }

  const activeTheme = (project.theme ?? null) as Theme | null;
  const workspaceTheme = (workspace.theme ?? "default") as Theme;
  const hasOverride = activeTheme != null;

  return (
    <Card>
      <Stack gap="r4">
        <Row gap="r5" align="center">
          <Palette size={18} className="text-accent" />
          <Text variant="h5">Project Theme</Text>
        </Row>
        <Text variant="body-2" color="secondary">
          Override the workspace theme for this project. All project members will see this theme
          when viewing the project.
        </Text>

        {hasOverride && (
          <div>
            <Button
              variant="ghost"
              size="sm"
              disabled={themeSaving}
              onClick={() => void updateTheme(null)}
            >
              <RotateCcw size={14} />
              Use Workspace Theme ({THEME_LABELS[workspaceTheme]})
            </Button>
          </div>
        )}

        {!hasOverride && (
          <Text variant="body-3" color="muted">
            Currently inheriting the workspace theme:{" "}
            <strong>{THEME_LABELS[workspaceTheme]}</strong>
          </Text>
        )}

        <ThemeGrid
          activeTheme={hasOverride ? activeTheme : null}
          onSelect={(t) => void updateTheme(t)}
          disabled={themeSaving}
          highlightedTheme={!hasOverride ? workspaceTheme : undefined}
        />
      </Stack>
    </Card>
  );
}
