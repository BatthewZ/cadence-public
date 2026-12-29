export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";

export const ACCOUNT_HEADER = "Cadence-Account";

export const IDEMPOTENT_REPLAYED_HEADER = "Idempotent-Replayed";

export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{1,255}$/;

export const IDEMPOTENCY_TTL_DAYS = 30;

export const WRITE_ERROR_CODES = {
  idempotencyInProgress: "idempotency_in_progress",
  idempotencyMismatch: "idempotency_mismatch",
  idempotencyNotReplayable: "idempotency_not_replayable",
  accountMismatch: "account_mismatch",
  idConflict: "id_conflict",
  descriptionConflict: "description_conflict",
} as const;

export type WriteErrorCode = (typeof WRITE_ERROR_CODES)[keyof typeof WRITE_ERROR_CODES];
