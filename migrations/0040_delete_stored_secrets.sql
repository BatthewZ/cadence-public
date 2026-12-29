DELETE FROM `idempotency_key`
WHERE CASE WHEN json_valid(`responseBody`) THEN
  json_extract(`responseBody`, '$.token.plaintext') IS NOT NULL
  OR json_extract(`responseBody`, '$.webhook.secret') IS NOT NULL
  OR json_extract(`responseBody`, '$.url') GLOB '*/api/calendar/feed/cdn_cal_*'
END;
