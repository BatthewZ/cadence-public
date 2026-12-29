import type { WorkspaceMember } from "@/web/contexts/WorkspaceContext";
import { formatDay } from "@/web/util/date";
import { getPriorityLabel } from "@/web/util/task-display";

export interface ActivityItem {
  id: string;
  taskId: string;
  actorId: string | null;
  actorName: string | null;
  actorImage: string | null;
  action: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
  apiTokenId?: string | null;
  tokenName?: string | null;
}

export interface GroupedActivity<T extends ActivityItem> {
  representative: T;
  items: T[];
  isLabelGroup: boolean;
  labelsAdded: string[];
  labelsRemoved: string[];
}

const LABEL_ACTIONS = new Set(["label_added", "label_removed"]);

export function groupLabelActivities<T extends ActivityItem>(
  activities: T[]
): GroupedActivity<T>[] {
  const groups: GroupedActivity<T>[] = [];
  let i = 0;

  while (i < activities.length) {
    const current = activities[i];

    if (!LABEL_ACTIONS.has(current.action)) {
      groups.push({
        representative: current,
        items: [current],
        isLabelGroup: false,
        labelsAdded: [],
        labelsRemoved: [],
      });
      i++;
      continue;
    }

    const batch: T[] = [current];
    let j = i + 1;
    while (
      j < activities.length &&
      LABEL_ACTIONS.has(activities[j].action) &&
      activities[j].actorId === current.actorId &&
      activities[j].taskId === current.taskId
    ) {
      batch.push(activities[j]);
      j++;
    }

    const labelsAdded: string[] = [];
    const labelsRemoved: string[] = [];
    for (const item of batch) {
      if (item.action === "label_added" && item.newValue) {
        labelsAdded.push(item.newValue);
      } else if (item.action === "label_removed" && item.newValue) {
        labelsRemoved.push(item.newValue);
      }
    }

    groups.push({
      representative: current,
      items: batch,
      isLabelGroup: batch.length > 1,
      labelsAdded,
      labelsRemoved,
    });

    i = j;
  }

  return groups;
}

export function formatGroupedLabelMessage(group: GroupedActivity<ActivityItem>): string {
  const parts: string[] = [];
  if (group.labelsAdded.length > 0) {
    parts.push(`added ${group.labelsAdded.map((l) => `"${l}"`).join(", ")}`);
  }
  if (group.labelsRemoved.length > 0) {
    parts.push(`removed ${group.labelsRemoved.map((l) => `"${l}"`).join(", ")}`);
  }
  return `updated labels (${parts.join("; ")})`;
}

export function formatTokenAttribution(
  activity: Pick<ActivityItem, "apiTokenId" | "tokenName">
): string | null {
  if (!activity.apiTokenId) return null;
  const name = activity.tokenName?.trim();
  return name ? `(via ${name})` : "(via deleted token)";
}

export function formatRelativeTime(timestamp: string | number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSeconds = Math.floor(diffMs / 1000);
  const diffMinutes = Math.floor(diffSeconds / 60);
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSeconds < 60) return "just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) return "yesterday";
  if (diffDays < 30) return `${diffDays}d ago`;

  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatRelativeFuture(timestamp: string | number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const diffMs = date.getTime() - now.getTime();
  const past = diffMs < 0;
  const absMs = Math.abs(diffMs);
  const absSeconds = Math.floor(absMs / 1000);
  const absMinutes = Math.floor(absSeconds / 60);
  const absHours = Math.floor(absMinutes / 60);
  const absDays = Math.floor(absHours / 24);

  const phrase = (qty: number, unit: string): string => {
    const plural = qty === 1 ? unit : `${unit}s`;
    return past ? `${qty} ${plural} ago` : `in ${qty} ${plural}`;
  };

  if (absSeconds < 60) return past ? "just now" : "in a moment";
  if (absMinutes < 60) return phrase(absMinutes, "minute");
  if (absHours < 24) return phrase(absHours, "hour");
  if (absDays < 30) return phrase(absDays, "day");
  if (absDays < 365) return phrase(Math.round(absDays / 30), "month");
  return phrase(Math.round(absDays / 365), "year");
}

function resolveUserName(userId: string | null, members: WorkspaceMember[]): string {
  if (!userId) return "Someone";
  const member = members.find((m) => m.userId === userId);
  return member?.user.name ?? "Someone";
}

function formatActivityDate(value: string | null): string | null {
  return formatDay(value, { month: "short", day: "numeric", year: "numeric" });
}

export function formatActivityMessage(activity: ActivityItem, members: WorkspaceMember[]): string {
  const { action, field, oldValue, newValue } = activity;

  switch (action) {
    case "created":
      if (newValue?.startsWith("Duplicated from:")) {
        return `duplicated this task (from "${newValue.replace("Duplicated from: ", "")}")`;
      }
      return "created this task";

    case "completed":
      return "marked as complete";

    case "reopened":
      return "reopened this task";

    case "assigned": {
      const name = resolveUserName(newValue, members);
      return `assigned to ${name}`;
    }

    case "unassigned": {
      const name = resolveUserName(oldValue, members);
      return `unassigned ${name}`;
    }

    case "moved":
      return `moved from ${oldValue ?? "unknown"} to ${newValue ?? "unknown"}`;

    case "description_updated":
      return "updated the description";

    case "priority_changed": {
      const oldLabel = oldValue ? getPriorityLabel(oldValue) : "None";
      const newLabel = newValue ? getPriorityLabel(newValue) : "None";
      return `changed priority from ${oldLabel} to ${newLabel}`;
    }

    case "title_changed":
      return "changed the title";

    case "due_date_changed": {
      const formatted = formatActivityDate(newValue);
      return formatted ? `set due date to ${formatted}` : "changed the due date";
    }

    case "due_date_removed":
      return "removed the due date";

    case "start_date_changed": {
      const formatted = formatActivityDate(newValue);
      return formatted ? `set start date to ${formatted}` : "changed the start date";
    }

    case "start_date_removed":
      return "removed the start date";

    case "comment_added": {
      const preview = newValue ? `: "${newValue}${newValue.length >= 100 ? "…" : ""}"` : "";
      return `added a comment${preview}`;
    }

    case "comment_updated":
      return "edited a comment";

    case "comment_deleted":
      return "deleted a comment";

    case "label_added":
      return `added label "${newValue}"`;

    case "label_removed":
      return `removed label "${newValue}"`;

    case "attachment_added":
      return `attached ${newValue}`;

    case "attachment_removed":
      return `removed attachment ${newValue}`;

    default:
      if (field && oldValue && newValue) {
        return `changed ${field} from ${oldValue} to ${newValue}`;
      }
      if (field && newValue) {
        return `set ${field} to ${newValue}`;
      }
      return `performed ${action.replace(/_/g, " ")}`;
  }
}
