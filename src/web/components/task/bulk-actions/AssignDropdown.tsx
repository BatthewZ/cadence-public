import { UserPlus, UserX } from "lucide-react";

import { Avatar } from "@/web/components/ui/Avatar";
import { Button } from "@/web/components/ui/Button";
import { DropdownMenu } from "@/web/components/ui/DropdownMenu";
import type { Assignee } from "@/web/lib/writes/tasks";

export function AssignDropdown({
  members,
  onSelect,
}: {
  members: Assignee[];
  onSelect: (assignee: Assignee | null) => void;
}) {
  return (
    <DropdownMenu placement="top-start">
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="sm">
          <UserPlus size={14} />
          <span className="hidden sm:inline ml-1">Assign</span>
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content className="min-w-[10rem] max-h-[15rem] overflow-y-auto">
        <DropdownMenu.Item
          index={0}
          icon={<UserX size={14} className="text-fg-muted" />}
          onSelect={() => onSelect(null)}
        >
          Unassigned
        </DropdownMenu.Item>
        <DropdownMenu.Divider />
        {members.map((m, i) => (
          <DropdownMenu.Item
            key={m.id}
            index={i + 1}
            icon={<Avatar size="xs" name={m.name} src={m.image} className="!size-4" />}
            onSelect={() => onSelect(m)}
          >
            {m.name}
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
}
