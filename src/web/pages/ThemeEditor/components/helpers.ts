import { formatHex, parse } from "culori";

import { ALL_TOKENS } from "./token-constants";

function getComputedVar(variable: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
}

function snapshotAll(): Record<string, string> {
  const snap: Record<string, string> = {};
  for (const t of ALL_TOKENS) {
    snap[t.variable] = getComputedVar(t.variable);
  }
  return snap;
}

function toHex(raw: string): string {
  const v = raw.trim();
  if (v.startsWith("#")) return v;

  const parsed = parse(v);
  if (parsed) return formatHex(parsed);

  return v;
}

export { getComputedVar, snapshotAll, toHex };
