import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type SyntheticEvent, useCallback, useState } from "react";

import {
  type CreateWebhookInput,
  createWebhookSchema,
  type UpdateWebhookInput,
} from "@/shared/schemas/webhook";
import type { WebhookEventType } from "@/shared/types/webhook";
import {
  isUnavailableOffline,
  type LoadStatus,
  useOnlineOnly,
} from "@/web/components/sync/use-online-only";
import { useToast } from "@/web/components/ui/ToastContext";
import { useFieldErrors } from "@/web/hooks/use-field-errors";
import { api, apiErrorMessage } from "@/web/lib/api/client";
import { queryKeys } from "@/web/lib/query-keys";

export interface WebhookProject {
  id: string;
  name: string;
  status: string;
}

export type WebhookOwner =
  | {
      kind: "workspace";
      id: string;
      projects: readonly WebhookProject[];
      projectsStatus: LoadStatus;
      retryProjects: () => void;
    }
  | { kind: "project"; id: string };

export interface TestDeliveryResult {
  id: string;
  success: boolean;
  statusCode: number | null;
  response: string | null;
}

export interface DeliveryRow {
  id: string;
  webhookId: string;
  event: string;
  statusCode: number | null;
  success: boolean;
  response: string | null;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  lastAttemptAt: string;
}

export interface WebhookRow {
  id: string;
  workspaceId: string;
  projectId: string | null;
  name: string;
  url: string;
  events: string;
  active: boolean;
  consecutiveFailures: number;
  createdAt: string;
  updatedAt: string;
  secret?: string;
}

export function parseEvents(raw: string): WebhookEventType[] {
  try {
    return JSON.parse(raw) as WebhookEventType[];
  } catch {
    return [];
  }
}

interface WebhookFormValues {
  name: string;
  url: string;
  events: WebhookEventType[];
  projectId: string | null;
  active: boolean;
}

const BLANK_FORM: WebhookFormValues = {
  name: "",
  url: "",
  events: [],
  projectId: null,
  active: true,
};

function useWebhookForm() {
  const [values, setValues] = useState(BLANK_FORM);
  const [savedProjectId, setSavedProjectId] = useState(BLANK_FORM.projectId);
  const { fieldErrors, clearFieldError, setFromZodError, resetFieldErrors } = useFieldErrors();

  return {
    values,
    savedProjectId,
    errors: fieldErrors,
    canSubmit: !!values.name.trim() && !!values.url.trim() && values.events.length > 0,
    change: (changes: Partial<WebhookFormValues>) => {
      setValues((current) => ({ ...current, ...changes }));
      Object.keys(changes).forEach(clearFieldError);
    },
    restart: (initial: WebhookFormValues = BLANK_FORM) => {
      setValues(initial);
      setSavedProjectId(initial.projectId);
      resetFieldErrors();
    },
    validate: (): CreateWebhookInput | null => {
      const result = createWebhookSchema.safeParse({
        name: values.name.trim(),
        url: values.url.trim(),
        events: values.events,
        ...(values.projectId ? { projectId: values.projectId } : {}),
      });
      if (result.success) return result.data;
      setFromZodError(result.error);
      return null;
    },
  };
}

export type WebhookForm = ReturnType<typeof useWebhookForm>;

export function useWebhooks(owner: WebhookOwner, { canManage = true } = {}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const onlineOnly = useOnlineOnly();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const keys = owner.kind === "workspace" ? queryKeys.workspaces : queryKeys.projects;
  const listKey = keys.webhooks(owner.id);
  const listPath = `/api/${owner.kind}s/${owner.id}/webhooks`;

  const listQuery = useQuery({
    queryKey: listKey,
    queryFn: () => api.get<{ webhooks: WebhookRow[] }>(listPath),
    enabled: !!owner.id && canManage,
    staleTime: 30_000,
  });

  const detailQuery = useQuery({
    queryKey: keys.webhookDetail(owner.id, selectedId ?? ""),
    queryFn: () =>
      api.get<{ webhook: WebhookRow; deliveries: DeliveryRow[] }>(`${listPath}/${selectedId}`),
    enabled: !!owner.id && !!selectedId,
    staleTime: 15_000,
  });

  const createForm = useWebhookForm();
  const [creating, setCreating] = useState(false);
  const createMutation = useMutation({
    mutationFn: (input: CreateWebhookInput) => api.post<{ webhook: WebhookRow }>(listPath, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: listKey });
      toast("Webhook created.", { variant: "success" });
    },
  });
  const { reset: resetCreate } = createMutation;
  const closeCreate = useCallback(() => {
    setCreating(false);
    resetCreate();
  }, [resetCreate]);

  const editForm = useWebhookForm();
  const [editing, setEditing] = useState(false);
  const updateMutation = useMutation({
    mutationFn: ({ id, ...input }: UpdateWebhookInput & { id: string }) =>
      api.patch<{ webhook: WebhookRow }>(`${listPath}/${id}`, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: listKey });
      toast("Webhook updated.", { variant: "success" });
    },
  });
  const { reset: resetUpdate } = updateMutation;
  const closeEdit = useCallback(() => {
    setEditing(false);
    resetUpdate();
  }, [resetUpdate]);

  function update(input: UpdateWebhookInput) {
    if (!selectedId) return;
    updateMutation.mutate(
      { id: selectedId, ...input },
      {
        onSuccess: ({ webhook }) => {
          if (!webhook.secret) setEditing(false);
        },
      }
    );
  }

  const testMutation = useMutation({
    mutationFn: (id: string) =>
      api.post<{ delivery: TestDeliveryResult | null }>(`${listPath}/${id}/test`, {}),
    onSuccess: (_result, id) => {
      void qc.invalidateQueries({ queryKey: keys.webhookDetail(owner.id, id) });
    },
    onError: () => {
      toast("Test delivery failed.", { variant: "error" });
    },
  });

  function select(id: string | null) {
    setSelectedId(id);
    testMutation.reset();
  }

  const [deleteTarget, setDeleteTarget] = useState<WebhookRow | null>(null);
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`${listPath}/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: listKey, exact: true });
      toast("Webhook deleted.", { variant: "success" });
      setDeleteTarget(null);
      select(null);
    },
  });
  const { reset: resetDelete } = deleteMutation;
  const cancelDelete = useCallback(() => {
    if (deleteMutation.isPending) return;
    setDeleteTarget(null);
    resetDelete();
  }, [deleteMutation.isPending, resetDelete]);

  return {
    owner,
    canManage,
    onlineOnly,
    selectedId,
    select,

    list: {
      webhooks: listQuery.data?.webhooks ?? [],
      loading: !canManage || listQuery.isLoading,
      error: listQuery.error,
      unavailableOffline: isUnavailableOffline(listQuery),
    },
    detail: {
      webhook: detailQuery.data?.webhook ?? null,
      deliveries: detailQuery.data?.deliveries ?? [],
      loading: detailQuery.isLoading,
      unavailableOffline: isUnavailableOffline(detailQuery),
    },

    create: {
      isOpen: creating,
      open: () => {
        createForm.restart();
        setCreating(true);
      },
      close: closeCreate,
      form: createForm,
      submit: (e: SyntheticEvent) => {
        e.preventDefault();
        const input = createForm.validate();
        if (input) createMutation.mutate(input);
      },
      isPending: createMutation.isPending,
      error: createMutation.error,
      secret: createMutation.data?.webhook.secret,
    },
    edit: {
      isOpen: editing,
      open: (webhook: WebhookRow) => {
        editForm.restart({
          name: webhook.name,
          url: webhook.url,
          events: parseEvents(webhook.events),
          projectId: owner.kind === "workspace" ? webhook.projectId : null,
          active: webhook.active,
        });
        resetUpdate();
        setEditing(true);
      },
      close: closeEdit,
      form: editForm,
      submit: (e: SyntheticEvent) => {
        e.preventDefault();
        const input = editForm.validate();
        if (!input) return;
        const { projectId, active } = editForm.values;
        update({ ...input, active, ...(owner.kind === "workspace" ? { projectId } : {}) });
      },
      regenerateSecret: () => {
        update({ regenerateSecret: true });
      },
      isPending: updateMutation.isPending,
      error: updateMutation.error,
      secret: updateMutation.data?.webhook.secret,
    },
    test: {
      send: (id: string) => testMutation.mutate(id),
      isPending: testMutation.isPending,
      result: testMutation.data?.delivery ?? null,
    },
    remove: {
      target: deleteTarget,
      ask: setDeleteTarget,
      cancel: cancelDelete,
      confirm: () => {
        if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
      },
      isPending: deleteMutation.isPending,
      error: deleteMutation.error
        ? apiErrorMessage(deleteMutation.error, "Failed to delete webhook.")
        : null,
    },
  };
}

export type Webhooks = ReturnType<typeof useWebhooks>;
