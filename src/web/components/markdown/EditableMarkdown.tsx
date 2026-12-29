import { type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from "react";

import { Button } from "@/web/components/ui/Button";
import { type WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { cn } from "@/web/util/style/style";

import { Markdown } from "./Markdown";
import { MarkdownEditor } from "./MarkdownEditor";

interface EditableMarkdownProps {
  value: string;
  draft: string | null;
  onDraftChange: (text: string) => void;
  onCancel: () => void;
  onSave: () => Promise<void>;
  members?: WorkspaceMember[];
  readOnly?: boolean;
  density?: "comfortable" | "compact";
  placeholder?: string;
}

const DEFAULT_PLACEHOLDER = "Add a description…";

export function EditableMarkdown(props: EditableMarkdownProps): React.JSX.Element {
  const {
    value,
    draft,
    onDraftChange,
    onCancel,
    onSave,
    members,
    readOnly = false,
    density = "comfortable",
    placeholder,
  } = props;

  const [saving, setSaving] = useState(false);
  const viewRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);

  const editing = draft !== null && !readOnly;
  const isEmpty = value.trim().length === 0;
  const placeholderText = placeholder ?? DEFAULT_PLACEHOLDER;

  useEffect(() => {
    if (saving || !hadFocus.current) return;
    hadFocus.current = false;
    if (document.activeElement !== document.body) return;
    const next = editing ? editorRef.current?.querySelector("textarea") : viewRef.current;
    next?.focus();
  }, [editing, saving]);

  const noteFocus = (): void => {
    hadFocus.current = editorRef.current?.contains(document.activeElement) ?? false;
  };

  const cancel = (): void => {
    if (saving) return;
    noteFocus();
    onCancel();
  };

  const save = async (): Promise<void> => {
    if (saving) return;
    noteFocus();
    setSaving(true);
    try {
      await onSave();
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    const rendered = isEmpty ? (
      <p className="text-body-2 text-fg-muted">{placeholderText}</p>
    ) : (
      <Markdown density={density} members={members}>
        {value}
      </Markdown>
    );

    if (readOnly) {
      return <div className="text-fg-primary">{rendered}</div>;
    }

    const isLinkTarget = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement && target.closest("a") !== null;

    const handleViewClick = (event: MouseEvent<HTMLDivElement>): void => {
      if (isLinkTarget(event.target)) return;
      onDraftChange(value);
    };

    const handleViewKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
      if (isLinkTarget(event.target)) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onDraftChange(value);
      }
    };

    return (
      <div
        ref={viewRef}
        role="button"
        tabIndex={0}
        aria-label="Edit description"
        onClick={handleViewClick}
        onKeyDown={handleViewKeyDown}
        className={cn(
          "cursor-text rounded-md border border-transparent -mx-r5 px-r5 py-r5 text-fg-primary",
          "duration-fast hover:border-border-default hover:bg-surface-1",
          "focus:outline-none focus-visible:border-border-focus focus-visible:bg-surface-1"
        )}
      >
        {rendered}
      </div>
    );
  }

  const handleEditKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.defaultPrevented) return;
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void save();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  };

  return (
    <div ref={editorRef} className="flex flex-col gap-r5" onKeyDown={handleEditKeyDown}>
      <MarkdownEditor
        value={draft}
        onChange={onDraftChange}
        members={members}
        density={density}
        disabled={saving}
        autoFocus
      />

      <div className="flex items-center justify-end gap-r4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={cancel}
          disabled={saving}
          title="Esc"
        >
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => void save()}
          disabled={saving}
          title="⌘↵"
        >
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}
