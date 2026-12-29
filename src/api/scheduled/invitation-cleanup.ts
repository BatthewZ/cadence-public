import { eq, lt, ne } from "drizzle-orm";

import type { Database } from "../../db";
import { invitation } from "../../db/schema/invitation";
import { daysAgo, deleteWhere, runPolicies } from "./retention";

const PENDING_GRACE_DAYS = 7;

export async function cleanupInvitations(db: Database): Promise<number> {
  return runPolicies({
    settled: () =>
      deleteWhere(
        db,
        invitation,
        ne(invitation.status, "pending"),
        lt(invitation.expiresAt, new Date())
      ),
    pending: () =>
      deleteWhere(
        db,
        invitation,
        eq(invitation.status, "pending"),
        lt(invitation.expiresAt, daysAgo(PENDING_GRACE_DAYS))
      ),
  });
}
