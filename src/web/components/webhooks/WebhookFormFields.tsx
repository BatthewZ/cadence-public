import { useId } from "react";

import { WORKSPACE_SCOPED_EVENTS } from "@/shared/types/webhook";
import { Checkbox, Field, FieldError, Input, Label, Select } from "@/web/components/form";
import { Divider } from "@/web/components/layout";
import { ListNotice } from "@/web/components/shell/LoadNotice";
import { Text } from "@/web/components/ui";
import type { WebhookForm, WebhookOwner, WebhookProject } from "@/web/hooks/use-webhooks";

import { WebhookEventSelector } from "./WebhookEventSelector";

function scopeChoices(projects: readonly WebhookProject[], savedId: string | null) {
  const choices = projects
    .filter((project) => project.status === "active" || project.id === savedId)
    .map(({ id, name, status }) => ({
      id,
      label: status === "active" ? name : `${name} (${status})`,
    }));
  const isListed = !savedId || choices.some((choice) => choice.id === savedId);
  return isListed ? choices : [{ id: savedId, label: "Specific project" }, ...choices];
}

export function WebhookFormFields({
  owner,
  form,
  withStatus,
}: {
  owner: WebhookOwner;
  form: WebhookForm;
  withStatus: boolean;
}) {
  const id = useId();
  const { values, errors, change } = form;

  function changeProject(projectId: string | null) {
    change({
      projectId,
      events: projectId
        ? values.events.filter((event) => !WORKSPACE_SCOPED_EVENTS.has(event))
        : values.events,
    });
  }

  return (
    <>
      <Field>
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          type="text"
          value={values.name}
          onChange={(e) => change({ name: e.target.value })}
          placeholder="My webhook"
          error={!!errors.name}
        />
        <FieldError>{errors.name}</FieldError>
      </Field>

      <Field>
        <Label htmlFor={`${id}-url`}>URL</Label>
        <Input
          id={`${id}-url`}
          type="url"
          value={values.url}
          onChange={(e) => change({ url: e.target.value })}
          placeholder="https://example.com/webhook"
          error={!!errors.url}
        />
        <FieldError>{errors.url}</FieldError>
        <Text variant="body-3" color="muted">
          Must use HTTPS.
        </Text>
      </Field>

      {owner.kind === "workspace" && (
        <Field>
          <Label htmlFor={`${id}-project`}>Project scope</Label>
          <Select
            id={`${id}-project`}
            value={values.projectId ?? ""}
            onChange={(e) => changeProject(e.target.value || null)}
          >
            <option value="">All projects</option>
            {scopeChoices(owner.projects, form.savedProjectId).map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.label}
              </option>
            ))}
          </Select>
          <ListNotice what="Projects" status={owner.projectsStatus} retry={owner.retryProjects} />
          <Text variant="body-3" color="muted">
            Optionally limit this webhook to events from a specific project.
          </Text>
        </Field>
      )}

      {withStatus && (
        <Field>
          <Label>Status</Label>
          <label className="flex items-center gap-r5 cursor-pointer">
            <Checkbox
              checked={values.active}
              onChange={(e) => change({ active: e.target.checked })}
            />
            <Text variant="body-2" as="span">
              {values.active ? "Active" : "Disabled"}
            </Text>
          </label>
        </Field>
      )}

      <Divider />
      <Field>
        <Text variant="body-2" weight="semibold">
          Events
        </Text>
        <WebhookEventSelector
          value={values.events}
          onChange={(events) => change({ events })}
          projectScoped={owner.kind === "project" || !!values.projectId}
        />
        <FieldError>{errors.events}</FieldError>
      </Field>
    </>
  );
}
