import { z } from "@hono/zod-openapi";

import { WORKSPACE_ROLES } from "../../types/roles";
import { THEMES } from "../../types/theme";
import type { WorkspacePolicy } from "../../types/workspace-policy";
import { EXPORT_FORMAT, EXPORT_FORMAT_VERSION, workspaceExportSchema } from "../workspace-export";
import { importPreviewSchema, importResultSchema } from "../workspace-import";
import { apiErrorResponseSchema } from "./errors";
import { isoTimestamp } from "./fields";
import { memberProfileSchema } from "./users";

const memberCount = z.number().int().nonnegative().openapi({
  description: "Number of members in this workspace",
});

const workspaceRole = z.enum(WORKSPACE_ROLES);

export const workspaceSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string().openapi({ description: "Unique among the workspaces of one owner." }),
    description: z.string().nullable(),
    ownerId: z.string(),
    theme: z.enum(THEMES).nullable().openapi({ description: "Null means the default theme." }),
    createdAt: isoTimestamp,
    updatedAt: isoTimestamp,
  })
  .openapi("Workspace");

export const createWorkspaceResponseSchema = z
  .object({ workspace: workspaceSchema.omit({ theme: true }).openapi("CreatedWorkspace") })
  .openapi("CreateWorkspaceResponse");

export const listWorkspacesResponseSchema = z
  .object({
    workspaces: z.array(
      workspaceSchema
        .extend({
          memberCount,
          role: workspaceRole.openapi({ description: "The caller's role in this workspace." }),
        })
        .openapi("ListedWorkspace")
    ),
  })
  .openapi("ListWorkspacesResponse");

export const workspacePolicyResponseSchema = z
  .object({
    allowMemberProjectCreation: z.boolean().openapi({
      description:
        "Whether workspace members (role `member`) may create projects and duplicate projects they administer. Owners and admins always may, regardless of this value. Defaults to true.",
      example: true,
    }),
  })
  .openapi("WorkspacePolicy") satisfies z.ZodType<WorkspacePolicy>;

const workspaceWithPolicySchema = workspaceSchema
  .extend({ policy: workspacePolicyResponseSchema })
  .openapi("WorkspaceWithPolicy");

export const workspaceDetailSchema = workspaceWithPolicySchema
  .extend({ memberCount })
  .openapi("WorkspaceDetail");

export const getWorkspaceResponseSchema = z
  .object({
    workspace: workspaceDetailSchema,
  })
  .openapi("GetWorkspaceResponse");

export const updateWorkspaceResponseSchema = z
  .object({ workspace: workspaceWithPolicySchema })
  .openapi("UpdateWorkspaceResponse");

const epochMilliseconds = (description: string) =>
  z.number().int().nullable().openapi({ description, example: 1767000000000 });

const epochSeconds = (description: string) =>
  z.number().int().nullable().openapi({ description, example: 1767000000 });

export const workspaceFreshnessResponseSchema = z
  .object({
    freshness: z.object({
      workspace: epochMilliseconds(
        "When the workspace itself last changed: its settings, or who is in it with which role. Unix time in milliseconds."
      ),
      projects: epochSeconds(
        "Newest `updatedAt` of any project, as Unix time in seconds, not milliseconds. Null when there are no projects."
      ),
      tasks: epochSeconds(
        "Newest `updatedAt` of any task, as Unix time in seconds, not milliseconds. Null when there are no tasks."
      ),
      projectCount: z.number().int().nonnegative().openapi({
        description: "Falls when a project is deleted, which moves no timestamp.",
      }),
      taskCount: z.number().int().nonnegative().openapi({
        description: "Falls when a task is deleted, which moves no timestamp.",
      }),
    }),
  })
  .openapi("WorkspaceFreshnessResponse");

const workspaceMembershipSchema = z.object({
  id: z.string().openapi({ description: "ID of the membership, not of the person." }),
  userId: z.string(),
  role: workspaceRole,
  joinedAt: isoTimestamp,
});

export const listWorkspaceMembersResponseSchema = z
  .object({
    members: z.array(
      workspaceMembershipSchema.extend({ user: memberProfileSchema }).openapi("WorkspaceMember")
    ),
  })
  .openapi("ListWorkspaceMembersResponse");

export const updateMemberRoleResponseSchema = z
  .object({
    member: workspaceMembershipSchema
      .extend({
        workspaceId: z.string(),
        invitedBy: z.string().nullable().openapi({
          description:
            "User ID of whoever invited them. Null for the owner, and once that person's account is deleted.",
        }),
      })
      .openapi("WorkspaceMembership"),
  })
  .openapi("UpdateMemberRoleResponse");

export const exportWorkspaceResponseSchema = z
  .object(workspaceExportSchema.shape)
  .openapi("WorkspaceExport", {
    example: {
      format: EXPORT_FORMAT,
      formatVersion: EXPORT_FORMAT_VERSION,
      exportedAt: "2025-01-15T09:30:00.000Z",
      exportedBy: "alice@example.com",
      workspace: { name: "Acme", slug: "acme", description: null, theme: null },
      users: [{ ref: "user-1", email: "alice@example.com", name: "Alice Smith" }],
      members: [{ userRef: "user-1", role: "owner", joinedAt: "2025-01-15T09:30:00.000Z" }],
      teams: [],
      webhooks: [],
      invitations: [],
      projects: [],
    },
  });

export const importWorkspaceResponseSchema = z
  .discriminatedUnion("dryRun", [
    z.object(importPreviewSchema.shape).openapi("ImportPreview"),
    z.object(importResultSchema.shape).openapi("ImportResult"),
  ])
  .openapi("ImportWorkspaceResponse");

export const importRefusedResponseSchema = apiErrorResponseSchema
  .extend({
    errors: z
      .array(z.string())
      .optional()
      .openapi({
        description:
          "The problems found in the file, each saying where it is: at most 25, then a line with the number left out. `error` repeats the first. Absent when no file arrived.",
        example: ["projects[0].tasks[2].title: Too small: expected string to have >=1 characters"],
      }),
  })
  .openapi("ImportRefusedResponse");
