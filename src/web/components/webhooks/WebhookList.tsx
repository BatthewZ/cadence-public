import { AlertTriangle, Webhook } from "lucide-react";

import { Row, Stack } from "@/web/components/layout";
import { OfflineUnavailable } from "@/web/components/sync/OfflineUnavailable";
import {
  Alert,
  Badge,
  EmptyState,
  EmptyStateDescription,
  EmptyStateTitle,
  Spinner,
  Text,
} from "@/web/components/ui";
import {
  parseEvents,
  type WebhookOwner,
  type WebhookRow,
  type Webhooks,
} from "@/web/hooks/use-webhooks";

import { limitedToProject } from "./limited-to-project";
import { WebhookStatusBadge } from "./WebhookStatusBadge";

export function WebhookList({
  webhooks: { owner, list, select },
  emptyDescription,
}: {
  webhooks: Webhooks;
  emptyDescription: string;
}) {
  if (list.unavailableOffline) {
    return <OfflineUnavailable what="This webhook list" className="min-h-0 py-r1" />;
  }

  return (
    <>
      {list.error && (
        <Alert variant="error">{list.error.message || "Failed to load webhooks."}</Alert>
      )}

      {list.loading ? (
        <Row justify="center" className="py-r1">
          <Spinner size="lg" />
        </Row>
      ) : list.webhooks.length > 0 ? (
        <Stack gap="r5">
          {list.webhooks.map((webhook) => (
            <WebhookCard
              key={webhook.id}
              owner={owner}
              webhook={webhook}
              onOpen={() => select(webhook.id)}
            />
          ))}
        </Stack>
      ) : list.error ? null : (
        <EmptyState size="md">
          <EmptyStateTitle>No webhooks</EmptyStateTitle>
          <EmptyStateDescription>{emptyDescription}</EmptyStateDescription>
        </EmptyState>
      )}
    </>
  );
}

function WebhookCard({
  owner,
  webhook,
  onOpen,
}: {
  owner: WebhookOwner;
  webhook: WebhookRow;
  onOpen: () => void;
}) {
  const eventCount = parseEvents(webhook.events).length;
  const project = limitedToProject(owner, webhook);
  const failing = webhook.consecutiveFailures > 0;

  return (
    <button
      type="button"
      className="w-full text-left bg-surface-0 rounded-lg border border-border-default/50 shadow-md p-r3 hover:border-accent/40 hover:shadow-lg transition-all duration-fast cursor-pointer focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-offset-2 focus-visible:outline-none"
      onClick={onOpen}
      aria-label={`View ${webhook.name} details`}
    >
      <Row justify="between" align="center" className="flex-wrap gap-r5">
        <Row gap="r5" align="center" className="min-w-0 flex-1">
          <Webhook size={18} className="text-fg-muted shrink-0" />
          <Stack gap="r6" className="min-w-0">
            <Row gap="r5" align="center">
              <Text variant="body-2" weight="semibold" as="span">
                {webhook.name}
              </Text>
              {failing && <AlertTriangle size={14} className="text-status-warning shrink-0" />}
            </Row>
            <Text
              variant="body-3"
              color="muted"
              as="span"
              className="font-mono truncate block max-w-80"
            >
              {webhook.url}
            </Text>
          </Stack>
        </Row>

        <Row gap="r5" align="center" className="shrink-0">
          {project && <Badge variant="info">{project.name ?? "Project"}</Badge>}
          <Text variant="body-3" color="muted" as="span">
            {eventCount} {eventCount === 1 ? "event" : "events"}
          </Text>
          <WebhookStatusBadge active={webhook.active} />
          {failing && <Badge variant="warning">{webhook.consecutiveFailures} failures</Badge>}
        </Row>
      </Row>
    </button>
  );
}
