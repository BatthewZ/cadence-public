import type { Database } from "../../db";
import { canReach } from "./access";

export const ASSIGNEE_NOT_ASSIGNABLE_MESSAGE = "Assignee must have access to this project";

export async function canUserBeAssigned(
  db: Database,
  projectId: string,
  userId: string
): Promise<boolean> {
  return canReach(db, "project", projectId, userId);
}

export async function retainAssignableAssignee(
  db: Database,
  projectId: string,
  assigneeId: string | null
): Promise<string | null> {
  if (!assigneeId) return null;
  return (await canUserBeAssigned(db, projectId, assigneeId)) ? assigneeId : null;
}
