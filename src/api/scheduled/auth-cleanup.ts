import { lt } from "drizzle-orm";

import type { Database } from "../../db";
import { session, verification } from "../../db/schema/auth";
import { deleteWhere, runPolicies } from "./retention";

export async function cleanupAuthTables(db: Database): Promise<number> {
  const now = new Date();
  return runPolicies({
    sessions: () => deleteWhere(db, session, lt(session.expiresAt, now)),
    verifications: () => deleteWhere(db, verification, lt(verification.expiresAt, now)),
  });
}
