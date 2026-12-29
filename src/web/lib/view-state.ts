import {
  MULTI_VALUE_PARAM_KEYS,
  type SavedViewState,
  TASK_VIEW_PARAM_KEYS,
} from "@/shared/schemas/saved-view";

const KNOWN_VIEW_TABS = ["board", "list", "timeline"] as const;

export type ViewTab = (typeof KNOWN_VIEW_TABS)[number];

const KNOWN_VIEW_TAB_SET: ReadonlySet<string> = new Set(KNOWN_VIEW_TABS);

const MULTI_VALUE_KEY_SET: ReadonlySet<string> = new Set(MULTI_VALUE_PARAM_KEYS);

const TASK_VIEW_PARAM_KEY_SET: ReadonlySet<string> = new Set(TASK_VIEW_PARAM_KEYS);

const RESERVED_SERIALIZE_KEYS: ReadonlySet<string> = new Set(["view"]);

export function captureViewState(tab: string, searchParams: URLSearchParams): SavedViewState {
  const params: Record<string, string> = {};
  for (const key of TASK_VIEW_PARAM_KEYS) {
    const value = searchParams.get(key);
    if (value !== null && value !== "") {
      params[key] = value;
    }
  }
  return { tab, params };
}

export function viewStateToSearch(state: SavedViewState, viewId: string): string {
  const search = new URLSearchParams();

  for (const key of TASK_VIEW_PARAM_KEYS) {
    const value = state.params[key];
    if (value !== undefined && value !== "") {
      search.set(key, value);
    }
  }

  const unknownKeys = Object.keys(state.params)
    .filter((key) => !TASK_VIEW_PARAM_KEY_SET.has(key) && !RESERVED_SERIALIZE_KEYS.has(key))
    .sort();
  for (const key of unknownKeys) {
    const value = state.params[key];
    if (value !== undefined && value !== "") {
      search.set(key, value);
    }
  }

  search.set("view", viewId);
  return search.toString();
}

export function clearViewSearch(searchParams: URLSearchParams): string {
  const next = new URLSearchParams(searchParams);
  next.delete("view");
  for (const key of TASK_VIEW_PARAM_KEYS) {
    next.delete(key);
  }
  return next.toString();
}

export function resolveViewTab(tab: string): ViewTab {
  return KNOWN_VIEW_TAB_SET.has(tab) ? (tab as ViewTab) : "board";
}

function normalizeParamValue(key: string, value: string | undefined): string {
  if (value === undefined || value === "") return "";
  if (!MULTI_VALUE_KEY_SET.has(key)) return value;
  return [...new Set(value.split(","))]
    .filter((segment) => segment !== "")
    .sort()
    .join(",");
}

export function isViewStateEqual(a: SavedViewState, b: SavedViewState): boolean {
  if (a.tab !== b.tab) return false;

  const keys = new Set([...Object.keys(a.params), ...Object.keys(b.params)]);
  for (const key of keys) {
    const left = normalizeParamValue(key, a.params[key]);
    const right = normalizeParamValue(key, b.params[key]);
    if (left !== right) return false;
  }
  return true;
}
