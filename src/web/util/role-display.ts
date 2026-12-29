import type { ProjectRole } from "@/shared/types/roles";

export const PROJECT_ROLE_DESCRIPTIONS: Record<ProjectRole, string> = {
  admin: "Everything a member can do, plus project settings, members, webhooks and deletion.",
  member: "Can create and edit tasks, comments, attachments, task groups and labels.",
  viewer: "Read-only. Can browse the board, save personal views and export the CSV.",
};

export function getRoleBadgeVariant(role: string): "default" | "info" | "success" {
  switch (role) {
    case "owner":
      return "success";
    case "admin":
      return "info";
    case "member":
    case "viewer":
    default:
      return "default";
  }
}
