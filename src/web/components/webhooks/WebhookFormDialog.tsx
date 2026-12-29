import type { ReactNode } from "react";

import { Row, Stack } from "@/web/components/layout";
import { Alert, Button, Dialog, Text } from "@/web/components/ui";
import type { WebhookOwner, Webhooks } from "@/web/hooks/use-webhooks";

import { SecretDisplay } from "./SecretDisplay";
import { WebhookFormFields } from "./WebhookFormFields";

export function WebhookFormDialog({
  owner,
  flow,
  title,
  submitLabel,
  submittingLabel,
  secretTitle,
  secretLabel,
  withStatus = false,
  children,
}: {
  owner: WebhookOwner;
  flow: Webhooks["create"] | Webhooks["edit"];
  title: string;
  submitLabel: string;
  submittingLabel: string;
  secretTitle: string;
  secretLabel: string;
  withStatus?: boolean;
  children?: ReactNode;
}) {
  return (
    <Dialog open={flow.isOpen} onClose={flow.close}>
      {flow.secret ? (
        <Stack gap="r4">
          <Text variant="h5">{secretTitle}</Text>
          <SecretDisplay secret={flow.secret} label={secretLabel} />
          <Row justify="end" className="pt-r3">
            <Button variant="primary" size="md" onClick={flow.close}>
              Done
            </Button>
          </Row>
        </Stack>
      ) : (
        <form onSubmit={flow.submit}>
          <Stack gap="r4">
            <Text variant="h5">{title}</Text>

            <WebhookFormFields owner={owner} form={flow.form} withStatus={withStatus} />

            {children}

            {flow.error && <Alert variant="error">{flow.error.message}</Alert>}

            <Row gap="r4" justify="end" className="pt-r3">
              <Button variant="ghost" size="md" type="button" onClick={flow.close}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={flow.isPending || !flow.form.canSubmit}
              >
                {flow.isPending ? submittingLabel : submitLabel}
              </Button>
            </Row>
          </Stack>
        </form>
      )}
    </Dialog>
  );
}
