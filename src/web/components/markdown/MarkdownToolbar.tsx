import {
  Bold,
  Code,
  Heading,
  Italic,
  Link,
  List,
  ListOrdered,
  type LucideIcon,
  Minus,
  Quote,
  SquareCode,
} from "lucide-react";
import { type MouseEvent } from "react";

import { IconButton } from "@/web/components/ui/IconButton";

export type MarkdownCommand =
  | { type: "wrap"; marker: "**" | "_" | "`" }
  | { type: "heading" }
  | { type: "blockquote" }
  | { type: "list"; ordered: boolean }
  | { type: "link" }
  | { type: "codeblock" }
  | { type: "hr" };

interface ToolbarButton {
  label: string;
  icon: LucideIcon;
  command: MarkdownCommand;
}

const BUTTON_GROUPS: ToolbarButton[][] = [
  [
    { label: "Bold", icon: Bold, command: { type: "wrap", marker: "**" } },
    { label: "Italic", icon: Italic, command: { type: "wrap", marker: "_" } },
    { label: "Inline code", icon: Code, command: { type: "wrap", marker: "`" } },
  ],
  [
    { label: "Heading", icon: Heading, command: { type: "heading" } },
    { label: "Quote", icon: Quote, command: { type: "blockquote" } },
    { label: "Bulleted list", icon: List, command: { type: "list", ordered: false } },
    { label: "Numbered list", icon: ListOrdered, command: { type: "list", ordered: true } },
  ],
  [
    { label: "Code block", icon: SquareCode, command: { type: "codeblock" } },
    { label: "Link", icon: Link, command: { type: "link" } },
    { label: "Divider", icon: Minus, command: { type: "hr" } },
  ],
];

export function MarkdownToolbar(props: {
  onCommand: (command: MarkdownCommand) => void;
  disabled?: boolean;
}): React.JSX.Element {
  const { onCommand, disabled } = props;

  const preserveFocus = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
  };

  return (
    <div className="flex flex-wrap items-center gap-r6" role="toolbar" aria-label="Formatting">
      {BUTTON_GROUPS.map((group, groupIndex) => (
        <div key={group[0].label} className="flex items-center gap-r6">
          {groupIndex > 0 && (
            <div className="mr-r6 h-5 w-px shrink-0 bg-border-default" aria-hidden="true" />
          )}
          {group.map(({ label, icon: Icon, command }) => (
            <IconButton
              key={label}
              type="button"
              aria-label={label}
              title={label}
              disabled={disabled}
              className="size-7 p-r6 text-fg-primary"
              onMouseDown={preserveFocus}
              onClick={() => onCommand(command)}
            >
              <Icon size={16} aria-hidden="true" className="shrink-0" />
            </IconButton>
          ))}
        </div>
      ))}
    </div>
  );
}
