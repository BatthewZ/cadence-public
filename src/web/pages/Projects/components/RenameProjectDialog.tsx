import { useState } from "react";

import { Input } from "@/web/components/form/Input";
import { Row, Stack } from "@/web/components/layout";
import { Button, Dialog, Text } from "@/web/components/ui";
import { useToast } from "@/web/components/ui/ToastContext";
import type { WorkspaceProject } from "@/web/contexts/WorkspaceContext";
import { editProject } from "@/web/lib/writes/projects";
import { useWrite } from "@/web/lib/writes/use-write";

export function RenameProjectDialog({
  renameTarget,
  onClose,
}: {
  renameTarget: WorkspaceProject | null;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const edit = useWrite(editProject);
  const [renameName, setRenameName] = useState("");
  const [renaming, setRenaming] = useState(false);

  const [namedFor, setNamedFor] = useState<WorkspaceProject | null>(null);
  if (renameTarget !== namedFor) {
    setNamedFor(renameTarget);
    if (renameTarget) setRenameName(renameTarget.name);
  }

  async function handleRename() {
    if (!renameTarget) return;
    const trimmed = renameName.trim();
    if (!trimmed || trimmed === renameTarget.name) {
      onClose();
      return;
    }
    setRenaming(true);
    const { status } = await edit({ project: renameTarget, fields: { name: trimmed } });
    setRenaming(false);
    if (status === "refused") return;
    toast("Project renamed", { variant: "success" });
    onClose();
  }

  return (
    <Dialog
      open={renameTarget !== null}
      onClose={() => {
        if (!renaming) onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleRename();
        }}
      >
        <Stack gap="r4">
          <Text variant="h5">Rename Project</Text>
          <Input
            type="text"
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            placeholder="Project name"
            maxLength={100}
            autoFocus
          />
          <Row gap="r4" justify="end">
            <Button variant="ghost" type="button" onClick={() => onClose()} disabled={renaming}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={!renameName.trim() || renameName.trim() === renameTarget?.name || renaming}
            >
              {renaming ? "Renaming..." : "Rename"}
            </Button>
          </Row>
        </Stack>
      </form>
    </Dialog>
  );
}
