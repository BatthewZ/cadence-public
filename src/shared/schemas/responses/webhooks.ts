import { z } from "@hono/zod-openapi";

import { WEBHOOK_EVENT_TYPES } from "../../types/webhook";
import { isoTimestamp, orNull } from "./fields";

export const webhookResponseSchema = z
  .object({
    id: z.uuid(),
    workspaceId: z.uuid(),
    projectId: z.uuid().nullable().openapi({
      description:
        "When set, only events from this project are sent. Null sends events from the whole workspace.",
    }),
    name: z.string(),
    url: z.string().url(),
    events: z.string().openapi({
      description: "JSON-encoded array of subscribed event types",
      example: '["task.created","task.updated"]',
    }),
    active: z.boolean().openapi({
      example: true,
      description:
        "False when a person turned it off, or after 10 failed attempts in a row, counting every retry. A delivery is tried up to 5 times.",
    }),
    consecutiveFailures: z.number().int().openapi({
      example: 0,
      description: "Failed attempts since the last successful one, counting every retry",
    }),
    createdAt: isoTimestamp,
    updatedAt: isoTimestamp,
  })
  .openapi("Webhook");

export const webhookWithSecretResponseSchema = webhookResponseSchema
  .extend({
    secret: z.string().openapi({
      description:
        "HMAC-SHA256 signing secret, 64 hex characters. Sent only when the webhook is created or the secret is regenerated.",
      example: "3f9a4be2c1d05877a6e1f0b9d2c3485e6f7a8b9c0d1e2f30415263748596a7b8",
    }),
  })
  .openapi("WebhookWithSecret");

const statusCodeSchema = z.number().int().nullable().openapi({
  description: "What the receiver answered. Null when it didn't answer.",
  example: 200,
});

const receivedResponseSchema = z.string().nullable().openapi({
  description:
    "The first 4096 characters of the receiver's response body, or why there was no answer",
  example: "OK",
});

export const webhookDeliveryResponseSchema = z
  .object({
    id: z.uuid(),
    webhookId: z.uuid(),
    event: z.string().openapi({ example: "task.created" }),
    payload: z.string().openapi({
      description: "What was sent, as text: a `WebhookPayloadEnvelope`",
      example: '{"id":"770e8400-e29b-41d4-a716-446655440000","event":"task.created"}',
    }),
    statusCode: statusCodeSchema,
    response: receivedResponseSchema,
    success: z.boolean().openapi({ example: true }),
    attempts: z.number().int().openapi({ example: 1 }),
    maxAttempts: z.number().int().openapi({ example: 5 }),
    nextRetryAt: z.string().nullable().openapi({
      description: "ISO 8601 timestamp of the next attempt. Null when there won't be another.",
    }),
    createdAt: isoTimestamp,
    lastAttemptAt: isoTimestamp,
  })
  .openapi("WebhookDelivery");

export const testDeliveryResultSchema = z
  .object({
    id: z.uuid(),
    success: z.boolean().openapi({ example: true }),
    statusCode: statusCodeSchema,
    response: receivedResponseSchema,
  })
  .openapi("TestDeliveryResult");

export const webhookPayloadEnvelopeSchema = z
  .object({
    id: z.uuid().openapi({ description: "Delivery ID" }),
    event: z.enum(WEBHOOK_EVENT_TYPES).openapi({
      description: "The event type that triggered this delivery",
    }),
    timestamp: z.string().openapi({
      description: "ISO 8601 timestamp of when the event occurred",
      example: "2025-01-15T09:30:00.000Z",
    }),
    workspace: z.object({
      id: z.uuid(),
      name: z.string(),
      slug: z.string(),
    }),
    project: z
      .object({
        id: z.uuid(),
        name: z.string(),
      })
      .optional()
      .openapi({ description: "Present for project-scoped events" }),
    actor: z
      .object({
        id: z.string(),
        name: z.string(),
        email: z.string().email(),
      })
      .openapi({ description: "The user who triggered the event" }),
    data: z.record(z.string(), z.unknown()).openapi({
      description: "Entity snapshot (task, project, member, etc.)",
    }),
    changes: z
      .record(z.string(), z.object({ from: z.unknown(), to: z.unknown() }))
      .optional()
      .openapi({
        description:
          "Field-level changes for update events. Each key is a field name with before/after values.",
      }),
  })
  .openapi("WebhookPayloadEnvelope");

export const createWebhookResponseSchema = z.object({
  webhook: webhookWithSecretResponseSchema,
});

export const listWebhooksResponseSchema = z.object({
  webhooks: z.array(webhookResponseSchema),
});

export const getWebhookResponseSchema = z.object({
  webhook: webhookResponseSchema,
  deliveries: z.array(webhookDeliveryResponseSchema),
});

export const updateWebhookResponseSchema = z.object({
  webhook: webhookResponseSchema
    .extend({
      secret: webhookWithSecretResponseSchema.shape.secret.optional().openapi({
        description: "The new signing secret. Only with `regenerateSecret: true`.",
      }),
    })
    .openapi("UpdatedWebhook"),
});

export const testWebhookResponseSchema = z.object({
  delivery: orNull(testDeliveryResultSchema).openapi({
    description: "Null when the test was sent but its result couldn't be recorded",
  }),
});
