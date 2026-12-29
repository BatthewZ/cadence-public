import { Badge } from "@/web/components/ui";

export function WebhookStatusBadge({ active }: { active: boolean }) {
  return <Badge variant={active ? "success" : "default"}>{active ? "Active" : "Disabled"}</Badge>;
}
