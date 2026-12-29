import { z } from "@hono/zod-openapi";

import { PROJECT_ROLES, PROJECT_STATUSES } from "../../types/roles";
import { THEMES } from "../../types/theme";
import { coverUnsplashResponseSchema, isoTimestamp } from "./fields";
import { memberProfileSchema } from "./users";

export const projectSchema = z
  .object({
    id: z.uuid(),
    workspaceId: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    icon: z.string().nullable(),
    status: z.enum(PROJECT_STATUSES),
    budget: z.number().int().nullable().openapi({ description: "In cents" }),
    theme: z.enum(THEMES).nullable(),
    autoAssignCreator: z.boolean().openapi({
      description: "Whether a task created without an assignee is assigned to its creator",
    }),
    coverImageKey: z.string().nullable().openapi({
      description:
        "Storage key of an uploaded cover, served at `/api/uploads/` followed by the key. Null when the cover is an Unsplash photo or there is none.",
    }),
    coverImagePosition: z.number().int().nullable().openapi({
      description: "Vertical position of the cover image, 0 to 100",
    }),
    coverUnsplash: coverUnsplashResponseSchema,
    position: z.string().nullable().openapi({
      description:
        "Fractional index that sorts the project in its workspace. Null until an older project is first listed or moved.",
    }),
    createdAt: isoTimestamp,
    updatedAt: isoTimestamp,
  })
  .openapi("Project");

export const listProjectsResponseSchema = z
  .object({
    projects: z.array(
      projectSchema
        .extend({
          memberCount: z.number().int().nonnegative(),
          taskGroupCount: z.number().int().nonnegative(),
        })
        .openapi("ProjectWithCounts")
    ),
  })
  .openapi("ListProjectsResponse");

export const getProjectResponseSchema = z
  .object({ project: projectSchema })
  .openapi("GetProjectResponse");

export const createProjectResponseSchema = z
  .object({
    project: projectSchema
      .omit({ coverImageKey: true, coverImagePosition: true, coverUnsplash: true })
      .openapi("CreatedProject", {
        description: "The project without its cover fields. A new project has no cover.",
      }),
  })
  .openapi("CreateProjectResponse");

export const updateProjectResponseSchema = z
  .object({ project: projectSchema })
  .openapi("UpdateProjectResponse");

export const duplicateProjectResponseSchema = z
  .object({
    project: projectSchema,
    skippedMemberIds: z.array(z.string()).openapi({
      description:
        "User IDs of members of the original who were left out because they are no longer in the workspace. Empty unless `includeMembers` was true.",
    }),
  })
  .openapi("DuplicateProjectResponse");

export const projectFreshnessResponseSchema = z
  .object({
    freshness: z.object({
      project: z.number().int().nullable().openapi({
        description:
          "When the project itself, its labels or its members last changed, in Unix **milliseconds**",
      }),
      tasks: z.number().int().nullable().openapi({
        description:
          "The newest `updatedAt` of its tasks, in Unix **seconds**. Null without tasks.",
      }),
      taskGroups: z.number().int().nullable().openapi({
        description:
          "The newest `updatedAt` of its task groups, in Unix **seconds**. Null without task groups.",
      }),
      taskCount: z.number().int().nonnegative(),
      taskGroupCount: z.number().int().nonnegative(),
    }),
  })
  .openapi("ProjectFreshnessResponse");

export const projectRoleSchema = z.enum(PROJECT_ROLES).openapi("ProjectRole");

const projectMembershipSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    userId: z.string(),
    role: projectRoleSchema,
    addedAt: isoTimestamp,
  })
  .openapi("ProjectMembership");

export const projectMemberSchema = projectMembershipSchema
  .extend({
    user: memberProfileSchema,
  })
  .openapi("ProjectMember");

export const listProjectMembersResponseSchema = z
  .object({ members: z.array(projectMemberSchema) })
  .openapi("ListProjectMembersResponse");

export const projectMembershipResponseSchema = z
  .object({ member: projectMembershipSchema })
  .openapi("ProjectMembershipResponse");
