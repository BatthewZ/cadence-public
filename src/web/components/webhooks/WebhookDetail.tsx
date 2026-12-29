import { ChevronLeft, Play, RefreshCw, Trash2 } from "lucide-react";

import { Divider, Row, Stack } from "@/web/components/layout";
import { OfflineUnavailable } from "@/web/components/sync/OfflineUnavailable";
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  EmptyStateDescription,
  EmptyStateTitle,
  Spinner,
  Text,
} from "@/web/components/ui";
import { ConfirmDialog } from "@/web/components/ui/ConfirmDialog";
import {
  type DeliveryRow,
  parseEvents,
  type WebhookOwner,
  type WebhookRow,
  type Webhooks,
} from "@/web/hooks/use-webhooks";

import { deliveryColumns } from "./delivery-columns";
import { limitedToProject } from "./limited-to-project";
import { TestResultDisplay } from "./TestResultDisplay";
import { WebhookFormDialog } from "./WebhookFormDialog";
import { WebhookStatusBadge } from "./WebhookStatusBadge";

export function WebhookDetail({ webhooks }: { webhooks: Webhooks }) {
  const { owner, canManage, detail, select, edit, test, remove } = webhooks;
  const { webhook } = detail;

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => select(null)} className="self-start">
        <ChevronLeft size={16} className="mr-r6" />
        Back to Webhooks
      </Button>

      {detail.unavailableOffline ? (
        <OfflineUnavailable what="This webhook" className="min-h-0 py-r1" />
      ) : detail.loading ? (
        <Row justify="center" className="py-r1">
          <Spinner size="lg" />
        </Row>
      ) : !webhook ? (
        <Alert variant="error">Webhook not found.</Alert>
      ) : (
        <Stack gap="r3">
          <Card>
            <Stack gap="r4">
              <Row justify="between" align="center">
                <Text variant="h5">{webhook.name}</Text>
                <Row gap="r5">
                  <WebhookStatusBadge active={webhook.active} />
                  {webhook.consecutiveFailures > 0 && (
                    <Badge variant="warning">
                      {webhook.consecutiveFailures} consecutive failures
                    </Badge>
                  )}
                </Row>
              </Row>

              <Divider />
              <WebhookSummary owner={owner} webhook={webhook} />
              <Divider />

              <Row gap="r5" className="flex-wrap">
                {canManage && <WebhookActions webhooks={webhooks} webhook={webhook} />}
              </Row>

              {test.result && <TestResultDisplay testResult={test.result} />}
            </Stack>
          </Card>

          <RecentDeliveries deliveries={detail.deliveries} />
        </Stack>
      )}

      {canManage && (
        <WebhookFormDialog
          owner={owner}
          flow={edit}
          title="Edit Webhook"
          submitLabel="Save Changes"
          submittingLabel="Saving..."
          secretTitle="Secret Regenerated"
          secretLabel="New Webhook Secret"
          withStatus
        >
          <Divider />
          <Row gap="r5" align="center">
            <RefreshCw size={14} className="text-fg-muted" />
            <Text variant="body-3" color="muted">
              Need a new signing secret?
            </Text>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              onClick={edit.regenerateSecret}
              disabled={edit.isPending}
            >
              Regenerate Secret
            </Button>
          </Row>
        </WebhookFormDialog>
      )}

      <ConfirmDialog
        open={remove.target !== null}
        onClose={remove.cancel}
        onConfirm={remove.confirm}
        title="Delete Webhook"
        confirmLabel="Delete"
        confirmingLabel="Deleting..."
        confirming={remove.isPending}
        error={remove.error}
      >
        Delete <strong>{remove.target?.name}</strong>? This will also remove all delivery history.
        This action cannot be undone.
      </ConfirmDialog>
    </>
  );
}

function WebhookSummary({ owner, webhook }: { owner: WebhookOwner; webhook: WebhookRow }) {
  const project = limitedToProject(owner, webhook);
  const showsScope = owner.kind === "workspace";

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-r4">
      <div className={showsScope ? undefined : "md:col-span-2"}>
        <Text variant="body-3" color="muted">
          URL
        </Text>
        <Text variant="body-2" className="font-mono break-all mt-r6">
          {webhook.url}
        </Text>
      </div>
      {showsScope && (
        <div>
          <Text variant="body-3" color="muted">
            Scope
          </Text>
          <Text variant="body-2" className="mt-r6">
            {project ? (project.name ?? "Specific project") : "All projects"}
          </Text>
        </div>
      )}
      <div className="md:col-span-2">
        <Text variant="body-3" color="muted">
          Subscribed Events
        </Text>
        <div className="flex flex-wrap gap-r6 mt-r6">
          {parseEvents(webhook.events).map((event) => (
            <Badge key={event} variant="info">
              {event}
            </Badge>
          ))}
        </div>
      </div>
    </div>
  );
}

function WebhookActions({
  webhooks: { edit, test, remove, onlineOnly },
  webhook,
}: {
  webhooks: Webhooks;
  webhook: WebhookRow;
}) {
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => edit.open(webhook)}
        disabled={onlineOnly.disabled}
        title={onlineOnly.title}
      >
        Edit
      </Button>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => test.send(webhook.id)}
        disabled={test.isPending || onlineOnly.disabled}
        title={onlineOnly.title}
      >
        {test.isPending ? (
          <Spinner size="sm" className="mr-r6" />
        ) : (
          <Play size={14} className="mr-r6" />
        )}
        Send Test
      </Button>
      <Button
        variant="danger"
        size="sm"
        onClick={() => remove.ask(webhook)}
        disabled={onlineOnly.disabled}
        title={onlineOnly.title}
      >
        <Trash2 size={14} className="mr-r6" />
        Delete
      </Button>
    </>
  );
}

function RecentDeliveries({ deliveries }: { deliveries: DeliveryRow[] }) {
  return (
    <Card>
      <Stack gap="r4">
        <Text variant="h5">Recent Deliveries</Text>
        <DataTable
          data={deliveries}
          columns={deliveryColumns}
          rowKey={(row) => row.id}
          emptyContent={
            <EmptyState size="sm">
              <EmptyStateTitle>No deliveries yet</EmptyStateTitle>
              <EmptyStateDescription>
                Deliveries will appear here when events are triggered.
              </EmptyStateDescription>
            </EmptyState>
          }
        />
      </Stack>
    </Card>
  );
}
