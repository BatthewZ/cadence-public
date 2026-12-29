import { isNull, lt } from "drizzle-orm";

import type { Database } from "../../db";
import { webhookDelivery } from "../../db/schema/webhook";
import { daysAgo, deleteBeyondNewest, deleteWhere, runPolicies } from "./retention";

const RETENTION_DAYS = 30;
const MAX_DELIVERIES_PER_WEBHOOK = 200;

export async function cleanupWebhookDeliveries(db: Database): Promise<number> {
  return runPolicies({
    age: () =>
      deleteWhere(db, webhookDelivery, lt(webhookDelivery.createdAt, daysAgo(RETENTION_DAYS))),
    cap: () =>
      deleteBeyondNewest(db, webhookDelivery, {
        owner: webhookDelivery.webhookId,
        createdAt: webhookDelivery.createdAt,
        keep: MAX_DELIVERIES_PER_WEBHOOK,
        deletable: isNull(webhookDelivery.nextRetryAt),
      }),
  });
}
