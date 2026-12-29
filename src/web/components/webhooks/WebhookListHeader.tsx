import { ExternalLink, Webhook } from "lucide-react";

import { Row, Stack } from "@/web/components/layout";
import { Button, Text } from "@/web/components/ui";
import type { Webhooks } from "@/web/hooks/use-webhooks";

import { WebhookFormDialog } from "./WebhookFormDialog";

export function WebhookListHeader({
  webhooks: { owner, canManage, onlineOnly, create },
  title,
  description,
}: {
  webhooks: Webhooks;
  title?: string;
  description: string;
}) {
  return (
    <>
      <Row justify="between" align="center">
        <Stack gap="r6">
          {title && <Text variant="h5">{title}</Text>}
          <Text variant="body-2" color="secondary">
            {description}{" "}
            <a
              href="/api/docs/webhooks"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-r6 text-accent hover:underline"
            >
              View webhook docs
              <ExternalLink size={12} />
            </a>
          </Text>
        </Stack>
        {canManage && (
          <Button
            variant="primary"
            size="md"
            onClick={create.open}
            disabled={onlineOnly.disabled}
            title={onlineOnly.title}
          >
            <Webhook size={16} className="mr-r6" />
            Create Webhook
          </Button>
        )}
      </Row>

      {canManage && (
        <WebhookFormDialog
          owner={owner}
          flow={create}
          title="Create Webhook"
          submitLabel="Create Webhook"
          submittingLabel="Creating..."
          secretTitle="Webhook Created"
          secretLabel="Webhook Signing Secret"
        />
      )}
    </>
  );
}
