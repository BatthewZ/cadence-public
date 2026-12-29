import { currentProjectTarget } from "../../lib/webhook-payloads";
import { webhookHandlers } from "../webhooks/webhooks.handlers";

export const {
  create: createProjectWebhook,
  list: listProjectWebhooks,
  get: getProjectWebhook,
  update: updateProjectWebhook,
  remove: deleteProjectWebhook,
  sendTest: testProjectWebhook,
} = webhookHandlers(currentProjectTarget);
