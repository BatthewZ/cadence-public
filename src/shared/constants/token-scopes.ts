export const TOKEN_SCOPES = [
  "workspace:read",
  "workspace:write",
  "project:read",
  "project:write",
  "project:delete",
  "task:read",
  "task:write",
  "task:delete",
  "label:read",
  "label:write",
  "attachment:read",
  "attachment:write",
  "team:read",
  "team:write",
  "invitation:write",
  "webhook:read",
  "webhook:write",
  "read:*",
  "write:*",
] as const;

export type TokenScope = (typeof TOKEN_SCOPES)[number];

type ResourceOf<Scope> = Scope extends `${infer Resource}:${string}` ? Resource : never;

export type ScopeResource = ResourceOf<Exclude<TokenScope, `${string}:*`>>;
