import { Plus as PlusIcon } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { Input } from "@/web/components/form/Input";
import { useProject } from "@/web/contexts/ProjectContext";
import { useSession } from "@/web/lib/auth/auth-client";
import { createTask } from "@/web/lib/writes/tasks";
import { useWrite } from "@/web/lib/writes/use-write";

export function AddTaskInline({ groupId }: { groupId: string }) {
  const { project } = useProject();
  const { data: session } = useSession();
  const create = useWrite(createTask);
  const [, setSearchParams] = useSearchParams();
  const [isEditing, setIsEditing] = useState(false);
  const [value, setValue] = useState("");
  const [validationError, setValidationError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const handleOpen = () => {
    setIsEditing(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleCancel = () => {
    setIsEditing(false);
    setValue("");
    setValidationError("");
  };

  const handleSubmit = async () => {
    const title = value.trim();
    if (!title || !project) {
      if (!title) {
        setValidationError("Task name is required");
        inputRef.current?.focus();
      }
      return;
    }
    setValidationError("");

    const id = crypto.randomUUID();
    setValue("");
    const { status } = await create({
      task: { id, title, projectId: project.id },
      workspaceId: project.workspaceId,
      taskGroupId: groupId,
      creator: session?.user,
      assignToCreator: project.autoAssignCreator ?? false,
    });
    if (status === "refused") {
      setValue((current) => current || title);
      return;
    }
    // Not setSearchParams({ task }): it drops the active filter params.
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("task", id);
      return next;
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void handleSubmit();
    } else if (e.key === "Escape") {
      handleCancel();
    }
  };

  if (!isEditing) {
    return (
      <button
        onClick={handleOpen}
        className="w-full flex items-center gap-1.5 px-3 py-2 text-body-2 text-fg-muted hover:text-accent hover:bg-accent-subtle rounded-md transition-all cursor-pointer"
      >
        <PlusIcon size={14} className="shrink-0" />
        Add task
      </button>
    );
  }

  return (
    <div className="px-0.5">
      <Input
        ref={inputRef}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          if (validationError) setValidationError("");
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (!value.trim()) handleCancel();
        }}
        placeholder="Task name..."
        className="text-body-3"
        error={!!validationError}
      />
      {validationError && <p className="text-body-3 text-status-error mt-1">{validationError}</p>}
    </div>
  );
}
