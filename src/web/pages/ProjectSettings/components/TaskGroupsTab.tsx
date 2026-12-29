import { ArrowDown, ArrowUp, Check, Pencil, Trash2 as Trash2Icon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { generateKeyBetween } from "@/shared/lib/fractional-index";
import type { TaskGroup } from "@/shared/types/api";
import { Field, Input, Label, Select, Toggle } from "@/web/components/form";
import { Row, Stack } from "@/web/components/layout";
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  EmptyStateActions,
  EmptyStateDescription,
  EmptyStateTitle,
  IconButton,
  Text,
} from "@/web/components/ui";
import type { useToast } from "@/web/components/ui/ToastContext";
import { useProject } from "@/web/contexts/ProjectContext";
import { sortByPosition } from "@/web/lib/sort-by-position";
import {
  createTaskGroup,
  deleteTaskGroup,
  editTaskGroup,
  reorderTaskGroup,
} from "@/web/lib/writes/task-groups";
import { useWrite } from "@/web/lib/writes/use-write";
import { TASK_GROUP_COLORS } from "@/web/util/task-display";

export function TaskGroupsTab({ toast }: { toast: ReturnType<typeof useToast>["toast"] }) {
  const { project, taskGroups: contextTaskGroups } = useProject();
  const { workspaceId } = project;
  const create = useWrite(createTaskGroup);
  const edit = useWrite(editTaskGroup);
  const reorder = useWrite(reorderTaskGroup);
  const remove = useWrite(deleteTaskGroup);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteGroupId, setDeleteGroupId] = useState<string | null>(null);
  const [targetGroupId, setTargetGroupId] = useState("");
  const [selectedGroup, setSelectedGroup] = useState<TaskGroup | null>(null);
  const [groupName, setGroupName] = useState("");
  const [groupColor, setGroupColor] = useState(TASK_GROUP_COLORS[0]);
  const [groupIsCompletion, setGroupIsCompletion] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const taskGroups = sortByPosition(contextTaskGroups);

  function openCreateDialog() {
    setSaveError(null);
    setGroupName("");
    setGroupColor(TASK_GROUP_COLORS[0]);
    setCreateDialogOpen(true);
  }

  function openEditDialog(group: TaskGroup) {
    setSaveError(null);
    setSelectedGroup(group);
    setGroupName(group.name);
    setGroupColor(group.color ?? TASK_GROUP_COLORS[0]);
    setGroupIsCompletion(group.isCompletionGroup);
    setEditDialogOpen(true);
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const name = groupName.trim();
    if (!name) return;

    setSaving(true);
    setSaveError(null);
    const group = { id: crypto.randomUUID(), name, projectId: project.id };
    const { status } = await create({ group, color: groupColor, workspaceId }, (error) =>
      setSaveError(createTaskGroup.refusalMessage(error))
    );
    setSaving(false);
    if (status === "refused") return;
    toast("Task group created.", { variant: "success" });
    setCreateDialogOpen(false);
  }

  async function handleEdit(e: FormEvent) {
    e.preventDefault();
    const name = groupName.trim();
    if (!name || !selectedGroup) return;

    setSaving(true);
    setSaveError(null);
    const fields = { name, color: groupColor, isCompletionGroup: groupIsCompletion };
    const { status } = await edit({ group: selectedGroup, fields, workspaceId }, (error) =>
      setSaveError(editTaskGroup.refusalMessage(error))
    );
    setSaving(false);
    if (status === "refused") return;
    toast("Task group updated.", { variant: "success" });
    setEditDialogOpen(false);
    setSelectedGroup(null);
  }

  function openDeleteDialog(groupId: string) {
    const otherGroups = taskGroups.filter((g) => g.id !== groupId);
    setDeleteGroupId(groupId);
    setTargetGroupId(otherGroups[0]?.id ?? "");
    setDeleteDialogOpen(true);
  }

  async function handleDelete() {
    const group = taskGroups.find((g) => g.id === deleteGroupId);
    if (!group || !targetGroupId) return;
    setDeleteDialogOpen(false);
    setDeleteGroupId(null);
    setTargetGroupId("");
    const { status } = await remove({ group, targetGroupId, workspaceId });
    if (status !== "refused") toast("Task group deleted.", { variant: "success" });
  }

  function handleReorder(groupId: string, direction: "up" | "down") {
    const idx = taskGroups.findIndex((g) => g.id === groupId);
    if (idx === -1) return;

    const targetIdx = direction === "up" ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= taskGroups.length) return;

    const before = targetIdx > 0 && direction === "up" ? taskGroups[targetIdx - 1].position : null;
    const after =
      targetIdx < taskGroups.length - 1 && direction === "down"
        ? taskGroups[targetIdx + 1].position
        : null;
    const neighbor = taskGroups[targetIdx].position;

    const newPosition =
      direction === "up"
        ? generateKeyBetween(before, neighbor)
        : generateKeyBetween(neighbor, after);

    void reorder({ group: taskGroups[idx], position: newPosition, workspaceId });
  }

  return (
    <>
      <Row justify="between" align="center">
        <Text variant="body-2" color="secondary">
          {taskGroups.length} {taskGroups.length === 1 ? "group" : "groups"}
        </Text>
        <Button variant="primary" size="md" onClick={openCreateDialog}>
          + Add Group
        </Button>
      </Row>

      {taskGroups.length === 0 ? (
        <EmptyState size="md">
          <EmptyStateTitle>No task groups</EmptyStateTitle>
          <EmptyStateDescription>
            Create task groups to organize your project tasks into columns or categories.
          </EmptyStateDescription>
          <EmptyStateActions>
            <Button variant="primary" size="md" onClick={openCreateDialog}>
              Create First Group
            </Button>
          </EmptyStateActions>
        </EmptyState>
      ) : (
        <Stack gap="r5">
          {taskGroups.map((group, idx) => (
            <Card
              key={group.id}
              className="border border-border-default bg-surface-0 rounded-lg overflow-hidden"
            >
              <Row justify="between" align="center" className="px-r5 py-r6">
                <Row gap="r4" align="center">
                  {group.isCompletionGroup ? (
                    <span className="size-4 rounded-full shrink-0 bg-status-success flex items-center justify-center">
                      <Check size={10} className="text-fg-inverse" />
                    </span>
                  ) : (
                    <span
                      className="inline-block size-4 rounded-full shrink-0 border border-border-default"
                      style={{ backgroundColor: group.color ?? undefined }}
                    />
                  )}
                  <Text variant="body-2" weight="semibold">
                    {group.name}
                  </Text>
                  {group.isCompletionGroup && (
                    <Badge variant="success" className="text-[0.625rem] px-1.5 py-0">
                      Auto-complete
                    </Badge>
                  )}
                  <Text variant="body-3" color="muted">
                    {group.taskCount} {group.taskCount === 1 ? "task" : "tasks"}
                  </Text>
                </Row>
                <Row gap="r5" align="center">
                  <IconButton
                    aria-label="Move up"
                    disabled={idx === 0}
                    onClick={() => handleReorder(group.id, "up")}
                  >
                    <ArrowUp size={16} />
                  </IconButton>
                  <IconButton
                    aria-label="Move down"
                    disabled={idx === taskGroups.length - 1}
                    onClick={() => handleReorder(group.id, "down")}
                  >
                    <ArrowDown size={16} />
                  </IconButton>
                  <IconButton
                    aria-label={`Edit ${group.name}`}
                    onClick={() => openEditDialog(group)}
                  >
                    <Pencil size={16} />
                  </IconButton>
                  <IconButton
                    aria-label={`Delete ${group.name}`}
                    className="hover:text-status-error"
                    onClick={() => openDeleteDialog(group.id)}
                    disabled={taskGroups.length < 2}
                  >
                    <Trash2Icon size={16} />
                  </IconButton>
                </Row>
              </Row>
            </Card>
          ))}
        </Stack>
      )}

      <Dialog open={createDialogOpen} onClose={() => setCreateDialogOpen(false)}>
        <form onSubmit={(e) => void handleCreate(e)}>
          <Stack gap="r4">
            <Text variant="h5">Create Task Group</Text>

            <Field>
              <Label htmlFor="group-name">Group Name</Label>
              <Input
                id="group-name"
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="To Do"
              />
            </Field>

            <Field>
              <Label>Color</Label>
              <Row gap="r5" wrap>
                {TASK_GROUP_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="size-8 rounded-full border-2 cursor-pointer"
                    style={{
                      backgroundColor: color,
                      borderColor: groupColor === color ? "var(--C-TEXT-PRIMARY)" : "transparent",
                    }}
                    onClick={() => setGroupColor(color)}
                    aria-label={`Select color ${color}`}
                  />
                ))}
              </Row>
            </Field>

            {saveError && <Alert variant="error">{saveError}</Alert>}

            <Row gap="r4" justify="end">
              <Button
                variant="ghost"
                size="md"
                type="button"
                onClick={() => setCreateDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="md" disabled={saving}>
                {saving ? "Creating..." : "Create Group"}
              </Button>
            </Row>
          </Stack>
        </form>
      </Dialog>

      <Dialog
        open={editDialogOpen}
        onClose={() => {
          setEditDialogOpen(false);
          setSelectedGroup(null);
        }}
      >
        <form onSubmit={(e) => void handleEdit(e)}>
          <Stack gap="r4">
            <Text variant="h5">Edit Task Group</Text>

            <Field>
              <Label htmlFor="edit-group-name">Group Name</Label>
              <Input
                id="edit-group-name"
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
              />
            </Field>

            <Field>
              <Label>Color</Label>
              <Row gap="r5" wrap>
                {TASK_GROUP_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="size-8 rounded-full border-2 cursor-pointer"
                    style={{
                      backgroundColor: color,
                      borderColor: groupColor === color ? "var(--C-TEXT-PRIMARY)" : "transparent",
                    }}
                    onClick={() => setGroupColor(color)}
                    aria-label={`Select color ${color}`}
                  />
                ))}
              </Row>
            </Field>

            <Field>
              <Row gap="r4" align="center" justify="between">
                <div>
                  <Label>Completion Group</Label>
                  <Text variant="body-3" color="muted">
                    Tasks moved into this group will automatically be marked as completed
                  </Text>
                </div>
                <Toggle
                  checked={groupIsCompletion}
                  onCheckedChange={setGroupIsCompletion}
                  tone="success"
                  aria-label="Completion Group"
                />
              </Row>
            </Field>

            {saveError && <Alert variant="error">{saveError}</Alert>}

            <Row gap="r4" justify="end">
              <Button
                variant="ghost"
                size="md"
                type="button"
                onClick={() => {
                  setEditDialogOpen(false);
                  setSelectedGroup(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="md" disabled={saving}>
                {saving ? "Saving..." : "Save Changes"}
              </Button>
            </Row>
          </Stack>
        </form>
      </Dialog>

      <Dialog
        open={deleteDialogOpen}
        onClose={() => {
          setDeleteDialogOpen(false);
          setDeleteGroupId(null);
          setTargetGroupId("");
        }}
      >
        <Stack gap="r4" className="p-r2">
          <Text variant="h5" weight="semibold">
            Delete Task Group
          </Text>
          <Text variant="body-2" color="secondary">
            All tasks in <strong>{taskGroups.find((g) => g.id === deleteGroupId)?.name}</strong>{" "}
            will be moved to the group you select below.
          </Text>

          <Field>
            <Label htmlFor="target-group">Move tasks to</Label>
            <Select
              id="target-group"
              value={targetGroupId}
              onChange={(e) => setTargetGroupId(e.target.value)}
            >
              {taskGroups
                .filter((g) => g.id !== deleteGroupId)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
            </Select>
          </Field>

          <Row gap="r4" justify="end" className="pt-r3">
            <Button
              variant="ghost"
              size="md"
              onClick={() => {
                setDeleteDialogOpen(false);
                setDeleteGroupId(null);
                setTargetGroupId("");
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="md"
              onClick={() => void handleDelete()}
              disabled={!targetGroupId}
            >
              Delete Group
            </Button>
          </Row>
        </Stack>
      </Dialog>
    </>
  );
}
