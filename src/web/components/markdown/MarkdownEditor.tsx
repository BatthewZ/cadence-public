import { Eye, Pencil } from "lucide-react";
import { type KeyboardEvent, useCallback, useLayoutEffect, useRef, useState } from "react";

import { MentionSuggestions } from "@/web/components/markdown/MentionSuggestions";
import { IconButton } from "@/web/components/ui/IconButton";
import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { useMentionAutocomplete } from "@/web/hooks/use-mention-autocomplete";
import { cn } from "@/web/util/style/style";

import { Markdown } from "./Markdown";
import { type MarkdownCommand, MarkdownToolbar } from "./MarkdownToolbar";
import {
  handleListEnter,
  insertCodeBlock,
  insertHr,
  insertLink,
  type MdSelection,
  toggleBlockquote,
  toggleHeading,
  toggleList,
  wrapInline,
} from "./transforms";

type EditorMode = "write" | "preview";

interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  members?: WorkspaceMember[];
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  density?: "comfortable" | "compact";
  collapsible?: boolean;
}

function applyCommand(command: MarkdownCommand, sel: MdSelection): MdSelection {
  switch (command.type) {
    case "wrap":
      return wrapInline(sel, command.marker);
    case "heading":
      return toggleHeading(sel, 1);
    case "blockquote":
      return toggleBlockquote(sel);
    case "list":
      return toggleList(sel, command.ordered);
    case "link":
      return insertLink(sel);
    case "codeblock":
      return insertCodeBlock(sel);
    case "hr":
      return insertHr(sel);
    default:
      return sel;
  }
}

export function MarkdownEditor(props: MarkdownEditorProps): React.JSX.Element {
  const {
    value,
    onChange,
    members,
    placeholder,
    disabled,
    autoFocus,
    density = "comfortable",
    collapsible = false,
  } = props;

  const [mode, setMode] = useState<EditorMode>("write");
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);

  const mention = useMentionAutocomplete({
    textareaRef,
    value,
    onChange,
    members: members ?? [],
  });

  useLayoutEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending) return;
    pendingSelectionRef.current = null;

    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(pending.start, pending.end);
  }, [value]);

  const didAutoFocusRef = useRef(false);
  useLayoutEffect(() => {
    if (didAutoFocusRef.current) return;
    didAutoFocusRef.current = true;
    if (autoFocus && !disabled) {
      textareaRef.current?.focus();
    }
  }, [autoFocus, disabled]);

  useLayoutEffect(() => {
    if (mode !== "write") return;
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [value, mode]);

  const applyTransform = useCallback(
    (transform: (sel: MdSelection) => MdSelection | null): boolean => {
      const textarea = textareaRef.current;
      if (!textarea) return false;

      const sel: MdSelection = {
        value,
        start: textarea.selectionStart,
        end: textarea.selectionEnd,
      };
      const next = transform(sel);
      if (
        next === null ||
        (next.value === value && next.start === sel.start && next.end === sel.end)
      ) {
        return false;
      }
      pendingSelectionRef.current = { start: next.start, end: next.end };
      onChange(next.value);
      return true;
    },
    [value, onChange]
  );

  const handleCommand = useCallback(
    (command: MarkdownCommand): void => {
      if (disabled) return;
      applyTransform((sel) => applyCommand(command, sel));
    },
    [disabled, applyTransform]
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): void => {
      if (disabled) return;

      if (mention.handleKeyDown(event)) return;

      const mod = event.metaKey || event.ctrlKey;

      if (mod && !event.altKey) {
        const key = event.key.toLowerCase();
        let command: MarkdownCommand | null = null;
        switch (key) {
          case "b":
            command = { type: "wrap", marker: "**" };
            break;
          case "i":
            command = { type: "wrap", marker: "_" };
            break;
          case "e":
            command = { type: "wrap", marker: "`" };
            break;
          case "k":
            command = { type: "link" };
            break;
        }
        if (command) {
          event.preventDefault();
          const cmd = command;
          applyTransform((sel) => applyCommand(cmd, sel));
          return;
        }
      }

      if (event.key === "Enter" && !mod && !event.shiftKey && !event.altKey) {
        if (applyTransform(handleListEnter)) {
          event.preventDefault();
        }
      }
    },
    [disabled, mention, applyTransform]
  );

  const hasContent = value.trim().length > 0;

  if (collapsible && mode === "preview" && !hasContent) {
    setMode("write");
  }

  const showChrome = !collapsible || focused || hasContent || mode === "preview";

  return (
    <div
      className={cn(
        "rounded-md border border-border-strong bg-surface-0 duration-fast",
        "focus-within:border-border-focus focus-within:ring-2 focus-within:ring-border-focus",
        disabled && "opacity-60"
      )}
    >
      {showChrome && (
        <div className="flex items-center gap-r6 rounded-t-md border-b border-border-default bg-surface-1 px-r5 py-r6">
          {mode === "write" ? (
            <MarkdownToolbar onCommand={handleCommand} disabled={disabled} />
          ) : (
            <span className="px-r6 text-body-3 font-medium text-fg-secondary">Preview</span>
          )}

          <div className="ml-auto shrink-0 pl-r6">
            {mode === "write" ? (
              <IconButton
                type="button"
                aria-label="Preview"
                title="Preview"
                className="size-7 p-r6 text-fg-secondary hover:text-fg-primary"
                onClick={() => setMode("preview")}
                disabled={disabled}
              >
                <Eye size={16} aria-hidden="true" className="shrink-0" />
              </IconButton>
            ) : (
              <IconButton
                type="button"
                aria-label="Edit"
                title="Edit"
                className="size-7 p-r6 text-fg-secondary hover:text-fg-primary"
                onClick={() => setMode("write")}
              >
                <Pencil size={16} aria-hidden="true" className="shrink-0" />
              </IconButton>
            )}
          </div>
        </div>
      )}

      {mode === "write" ? (
        <div className="relative">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={mention.handleChange}
            onKeyDown={handleKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={placeholder}
            disabled={disabled}
            rows={3}
            style={{ maxHeight: "20rem" }}
            className={cn(
              "md-editor__textarea block w-full resize-none overflow-y-auto bg-transparent px-r4 py-r5",
              "text-body-2 leading-relaxed text-fg-primary placeholder:text-fg-muted",
              "focus:outline-none disabled:cursor-not-allowed"
            )}
          />

          <MentionSuggestions
            open={mention.menuOpen}
            members={mention.filtered}
            activeIndex={mention.activeIndex}
            position={mention.menuPosition}
            menuRef={mention.menuRef}
            onActiveIndexChange={mention.setActiveIndex}
            onSelect={mention.insertMention}
          />
        </div>
      ) : (
        <div className="px-r4 py-r5">
          {hasContent ? (
            <Markdown density={density} members={members}>
              {value}
            </Markdown>
          ) : (
            <p className="text-body-3 text-fg-muted">Nothing to preview</p>
          )}
        </div>
      )}
    </div>
  );
}
