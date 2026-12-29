import {
  createWebhookResponseSchema,
  getWebhookResponseSchema,
  listWebhooksResponseSchema,
  testWebhookResponseSchema,
  updateWebhookResponseSchema,
} from "../../../shared/schemas/responses/webhooks";
import { MAX_WEBHOOKS_PER_WORKSPACE } from "../../lib/webhooks";
import { jsonResponse, refusal } from "../openapi-helpers";

const URL_RULES =
  "`url`: an HTTPS address on the public internet. Credentials in the address, `localhost`, `.local` names and private IP addresses are refused.";

export const CREATE_WEBHOOK_TEXT = `- ${URL_RULES}
- \`events\`: the event types to send.

The \`secret\` in the reply signs every delivery (\`X-Webhook-Signature\`). Store it: no other reply shows it unless you regenerate it. The caller is emailed the webhook's name, URL and events, so that a webhook made with a stolen token doesn't go unnoticed.

A workspace can have ${MAX_WEBHOOKS_PER_WORKSPACE} webhooks, counting those of its projects.`;

export const LIST_WEBHOOKS_TEXT = "Secrets are left out. The list isn't paginated.";

export const GET_WEBHOOK_TEXT =
  "Returns the webhook, without its secret, and its 20 newest deliveries, newest first.";

export const UPDATE_WEBHOOK_TEXT = `Changes the fields you send and keeps the rest.

- ${URL_RULES}
- \`events\`: replaces the whole list.
- \`active\`: \`false\` stops deliveries. \`true\` starts them again and, if the webhook was off, resets \`consecutiveFailures\`.
- \`regenerateSecret\`: \`true\` replaces the signing secret at once and returns the new one in \`webhook.secret\`. No other update returns a secret.`;

export const DELETE_WEBHOOK_TEXT = "Deletes the webhook and its delivery history.";

export const TEST_WEBHOOK_TEXT = `Sends a \`webhook.test\` event to the webhook's URL, waits up to 10 seconds for the answer and returns it. This works on a webhook that is turned off too. The reply is 200 even when the delivery failed: read \`delivery.success\`.

The test's payload has \`id\`, \`event\`, \`timestamp\`, \`workspace.id\`, \`data.message\` and, for a project's webhook, \`project.id\`. A failed test counts as a failed delivery: it is retried, and it counts toward turning the webhook off.`;

export const webhookNotFound = refusal("Webhook not found");

export const webhookLimitReached = refusal(
  `The workspace already has ${MAX_WEBHOOKS_PER_WORKSPACE} webhooks`
);

export const webhookCreated = jsonResponse(
  createWebhookResponseSchema,
  "Webhook created, with its signing secret"
);

export const webhookList = jsonResponse(listWebhooksResponseSchema, "The webhooks");

export const webhookWithDeliveries = jsonResponse(
  getWebhookResponseSchema,
  "The webhook and its newest deliveries"
);

export const webhookUpdated = jsonResponse(updateWebhookResponseSchema, "Webhook updated");

export const webhookDeleted = { description: "Webhook deleted" };

export const webhookTested = jsonResponse(testWebhookResponseSchema, "How the delivery went");
