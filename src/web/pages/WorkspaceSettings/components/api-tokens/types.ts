import { type ScopeResource, TOKEN_SCOPES, type TokenScope } from "@/shared/constants/token-scopes";

export type ProjectScopeMode = "all" | "selected";

export type ExpiryOption = 30 | 90 | 365 | "never";

export type TokenStatus = "active" | "rotating" | "expired" | "revoked";

export interface ApiTokenRow {
  id: string;
  userId: string;
  workspaceId: string;
  name: string;
  tokenPrefix: string;

  scopes: string[];
  projectScope: ProjectScopeMode;
  projectIds: string[] | null;

  lastUsedAt: string | null;
  expiresAt: string | null;
  revokeAt: string | null;
  revokedAt: string | null;
  rotatedToId: string | null;
  status: TokenStatus;

  createdAt: string;
}

export interface ApiTokenWithPlaintext extends ApiTokenRow {
  plaintext: string;
}

export interface ListApiTokensResponse {
  tokens: ApiTokenRow[];
}

export interface ApiTokenResponse {
  token: ApiTokenRow;
}

export interface ApiTokenCreatedResponse {
  token: ApiTokenWithPlaintext;
}

export interface ScopeGroup {
  label: string;
  description: string;
  scopes: { value: TokenScope; label: string }[];
}

const SCOPE_LABELS: Record<TokenScope, string> = {
  "workspace:read": "Read workspace",
  "workspace:write": "Modify workspace",
  "project:read": "Read projects",
  "project:write": "Modify projects",
  "project:delete": "Delete projects",
  "task:read": "Read tasks",
  "task:write": "Modify tasks",
  "task:delete": "Delete tasks",
  "label:read": "Read labels",
  "label:write": "Modify labels",
  "attachment:read": "Read attachments",
  "attachment:write": "Upload attachments",
  "team:read": "Read teams",
  "team:write": "Modify teams",
  "invitation:write": "Send invitations",
  "webhook:read": "Read webhooks",
  "webhook:write": "Modify webhooks",
  "read:*": "All read scopes",
  "write:*": "All write scopes",
};

const RESOURCE_GROUPS: Record<ScopeResource, { label: string; description: string }> = {
  workspace: { label: "Workspace", description: "Read or modify workspace settings." },
  project: { label: "Projects", description: "Read, modify, or delete projects." },
  task: { label: "Tasks", description: "Read, modify, or delete tasks." },
  label: { label: "Labels", description: "Read or modify project labels." },
  attachment: { label: "Attachments", description: "Read or upload task attachments." },
  team: { label: "Teams", description: "Read or modify teams." },
  invitation: { label: "Invitations", description: "Send workspace invitations." },
  webhook: { label: "Webhooks", description: "Manage outbound webhook subscriptions." },
};

const scopeOptions = (belongs: (scope: TokenScope) => boolean) =>
  TOKEN_SCOPES.filter(belongs).map((value) => ({ value, label: SCOPE_LABELS[value] }));

export const SCOPE_GROUPS: ScopeGroup[] = [
  ...Object.entries(RESOURCE_GROUPS).map(([resource, group]) => ({
    ...group,
    scopes: scopeOptions((scope) => scope.startsWith(`${resource}:`)),
  })),
  {
    label: "Aggregates",
    description: "Grant every read or every write scope at once.",
    scopes: scopeOptions((scope) => scope.endsWith(":*")),
  },
];

export const ALL_READ_SCOPES: TokenScope[] = TOKEN_SCOPES.filter((scope) =>
  scope.endsWith(":read")
);
