import { WebhookDetail } from "@/web/components/webhooks/WebhookDetail";
import { WebhookList } from "@/web/components/webhooks/WebhookList";
import { WebhookListHeader } from "@/web/components/webhooks/WebhookListHeader";
import { useWebhooks } from "@/web/hooks/use-webhooks";

export function WebhooksTab({ projectId }: { projectId: string }) {
  const webhooks = useWebhooks({ kind: "project", id: projectId });

  if (webhooks.selectedId) return <WebhookDetail webhooks={webhooks} />;

  return (
    <>
      <WebhookListHeader
        webhooks={webhooks}
        description="Receive HTTP callbacks when events happen in this project."
      />
      <WebhookList
        webhooks={webhooks}
        emptyDescription="Create a webhook to start receiving event notifications for this project."
      />
    </>
  );
}
