export interface WorkspacePolicy {
  allowMemberProjectCreation: boolean;
}

export const DEFAULT_WORKSPACE_POLICY: WorkspacePolicy = {
  allowMemberProjectCreation: true,
};

export const WORKSPACE_POLICY_KEYS = Object.keys(DEFAULT_WORKSPACE_POLICY) as ReadonlyArray<
  keyof WorkspacePolicy
>;

export function resolveWorkspacePolicy(stored: string | null | undefined): WorkspacePolicy {
  if (!stored) return { ...DEFAULT_WORKSPACE_POLICY };

  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return { ...DEFAULT_WORKSPACE_POLICY };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ...DEFAULT_WORKSPACE_POLICY };
  }

  const source = parsed as Record<string, unknown>;
  const resolved = { ...DEFAULT_WORKSPACE_POLICY };

  for (const key of WORKSPACE_POLICY_KEYS) {
    const value = source[key];
    if (typeof value === "boolean") {
      resolved[key] = value;
    }
  }

  return resolved;
}
