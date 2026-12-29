import { z } from "@hono/zod-openapi";

import { NOTIFICATION_TYPES } from "../../types/roles";
import { isoTimestamp } from "./fields";

const notificationSchema = z
  .object({
    id: z.string(),
    type: z.enum(NOTIFICATION_TYPES),
    title: z.string().openapi({
      description: "Ready-to-show sentence. Quotes the task or project name it is about.",
      example: 'You were assigned to "Implement login flow"',
    }),
    body: z.string().nullable().openapi({
      description: "For a mention, the first 200 characters of the comment.",
    }),
    read: z.boolean(),
    workspaceId: z.string().nullable().openapi({
      description: "Null on task notifications, which carry `projectId` instead.",
    }),
    projectId: z.string().nullable(),
    taskId: z.string().nullable(),
    commentId: z.string().nullable(),
    invitationId: z.string().nullable(),
    actorId: z.string().nullable().openapi({
      description:
        "Who caused it. Null, like `actorName` and `actorImage`, once their account is deleted.",
    }),
    actorName: z.string().nullable(),
    actorImage: z.string().nullable(),
    createdAt: isoTimestamp,
    readAt: isoTimestamp.nullable(),
  })
  .openapi("Notification");

export const listNotificationsResponseSchema = z
  .object({
    notifications: z.array(notificationSchema),
    nextCursor: z.string().nullable().openapi({
      description:
        "Pass it as `cursor` to get the next page. Null when this page wasn't full, so there is nothing after it.",
      example: "2025-01-15T10:30:00.000Z|770e8400-e29b-41d4-a716-446655440000",
    }),
  })
  .openapi("ListNotificationsResponse");

export const unreadCountResponseSchema = z
  .object({ count: z.number().int().nonnegative() })
  .openapi("UnreadCountResponse");
