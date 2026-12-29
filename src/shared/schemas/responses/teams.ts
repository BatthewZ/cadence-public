import { z } from "@hono/zod-openapi";

import { TEAM_ROLES } from "../../types/roles";
import { isoTimestamp } from "./fields";
import { memberProfileSchema } from "./users";

const teamSchema = z
  .object({
    id: z.string(),
    workspaceId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    createdAt: isoTimestamp,
    updatedAt: isoTimestamp,
  })
  .openapi("Team");

const teamMembershipSchema = z
  .object({
    id: z.string().openapi({ description: "ID of the membership, not of the person." }),
    teamId: z.string(),
    userId: z.string(),
    role: z.enum(TEAM_ROLES),
    joinedAt: isoTimestamp,
  })
  .openapi("TeamMembership");

export const teamResponseSchema = z.object({ team: teamSchema }).openapi("TeamResponse");

export const listTeamsResponseSchema = z
  .object({
    teams: z.array(
      teamSchema
        .extend({ memberCount: z.number().int().nonnegative() })
        .openapi("TeamWithMemberCount")
    ),
  })
  .openapi("ListTeamsResponse");

export const teamDetailResponseSchema = teamSchema
  .extend({
    members: z.array(
      teamMembershipSchema
        .omit({ teamId: true })
        .extend({ user: memberProfileSchema })
        .openapi("TeamMember")
    ),
  })
  .openapi("TeamDetail");

export const addTeamMemberResponseSchema = z
  .object({ member: teamMembershipSchema })
  .openapi("AddTeamMemberResponse");
