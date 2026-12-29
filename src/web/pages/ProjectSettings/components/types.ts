import type { ProjectRole } from "@/shared/types/roles";

export interface AddProjectMemberInput {
  userId: string;
  role: ProjectRole;
}
