UPDATE `api_token` SET `revokedAt` = unixepoch()
WHERE `revokedAt` IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM `workspace_member`
    WHERE `workspace_member`.`workspaceId` = `api_token`.`workspaceId`
      AND `workspace_member`.`userId` = `api_token`.`userId`
  );
--> statement-breakpoint
DELETE FROM `calendar_feed_token`
WHERE NOT EXISTS (
  SELECT 1 FROM `workspace_member`
  WHERE `workspace_member`.`workspaceId` = `calendar_feed_token`.`workspaceId`
    AND `workspace_member`.`userId` = `calendar_feed_token`.`userId`
);
