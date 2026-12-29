import { type RefObject } from "react";

import { Avatar } from "@/web/components/ui/Avatar";
import { Text } from "@/web/components/ui/Text";
import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { cn } from "@/web/util/style/style";

export interface MentionSuggestionsProps {
  open: boolean;
  members: WorkspaceMember[];
  activeIndex: number;
  position: { top: number; left: number };
  menuRef: RefObject<HTMLDivElement | null>;
  onActiveIndexChange: (index: number) => void;
  onSelect: (member: WorkspaceMember) => void;
}

export function MentionSuggestions({
  open,
  members,
  activeIndex,
  position,
  menuRef,
  onActiveIndexChange,
  onSelect,
}: MentionSuggestionsProps) {
  if (!open || members.length === 0) return null;

  return (
    <div
      ref={menuRef}
      className={cn(
        "absolute z-50 min-w-[12.5rem] max-w-[17.5rem] max-h-[12.5rem] overflow-y-auto",
        "bg-surface-0 border border-border-default rounded-lg shadow-lg",
        "py-1"
      )}
      style={{
        top: position.top,
        left: position.left,
      }}
      role="listbox"
      aria-label="Mention suggestions"
    >
      {members.map((member, index) => (
        <button
          key={member.userId}
          type="button"
          role="option"
          aria-selected={index === activeIndex}
          className={cn(
            "flex items-center gap-2 w-full px-3 py-1.5 text-left",
            "transition-colors duration-fast",
            index === activeIndex
              ? "bg-surface-2 text-fg-primary"
              : "text-fg-secondary hover:bg-surface-1"
          )}
          onMouseEnter={() => onActiveIndexChange(index)}
          onMouseDown={(e) => {
            e.preventDefault();
            onSelect(member);
          }}
        >
          <Avatar size="xs" name={member.user.name} src={member.user.image} />
          <div className="min-w-0 flex-1">
            <Text variant="body-2" className="truncate">
              {member.user.name}
            </Text>
            <Text variant="body-3" color="muted" className="truncate">
              {member.user.email}
            </Text>
          </div>
        </button>
      ))}
    </div>
  );
}
