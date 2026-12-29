import { Bookmark, BookmarkPlus, Check, FilterX, Pencil, RefreshCw, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import type { SavedView } from "@/shared/types/api";
import { DropdownMenu } from "@/web/components/ui/DropdownMenu";
import { useToast } from "@/web/components/ui/ToastContext";
import { useWorkspace } from "@/web/contexts/WorkspaceContext";
import { useSavedViews } from "@/web/hooks/use-saved-views";
import { ApiError, apiErrorMessage } from "@/web/lib/api/client";
import { useSession } from "@/web/lib/auth/auth-client";
import {
  captureViewState,
  clearViewSearch,
  isViewStateEqual,
  resolveViewTab,
  viewStateToSearch,
} from "@/web/lib/view-state";
import { createSavedView, deleteSavedView, editSavedView } from "@/web/lib/writes/saved-views";
import { useWrite } from "@/web/lib/writes/use-write";

type OnRefused = (error: unknown) => void;

export interface ViewSwitcherProps {
  projectId: string;
}

function useViewSwitcherState(projectId: string) {
  const { workspace } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const segments = location.pathname.split("/");
  const tab = resolveViewTab(segments[segments.length - 1]);

  const currentState = useMemo(() => captureViewState(tab, searchParams), [tab, searchParams]);

  const capturable = Object.keys(currentState.params).length > 0;

  const basePath = `/w/${workspace.slug}/projects/${projectId}`;

  const { data } = useSavedViews(projectId);
  const views = data?.views;

  const create = useWrite(createSavedView);
  const { data: session } = useSession();

  async function createAndApply(name: string, onRefused: OnRefused): Promise<boolean> {
    const id = crypto.randomUUID();
    const creatorId = session?.user.id ?? "";
    const view = { projectId, creatorId, id, name, state: currentState };
    const outcome = await create(view, onRefused);
    if (outcome.status === "refused") return false;
    void navigate(`${basePath}/${tab}?${viewStateToSearch(currentState, id)}`);
    return true;
  }

  return { views, currentState, capturable, basePath, tab, navigate, searchParams, createAndApply };
}

interface ViewNameFormProps {
  ariaLabel: string;
  defaultValue?: string;
  placeholder?: string;
  className?: string;
  onCommit: (trimmedName: string, onRefused: OnRefused) => Promise<void>;
  onCancel: () => void;
}

function ViewNameForm({
  ariaLabel,
  defaultValue = "",
  placeholder = "View name",
  className,
  onCommit,
  onCancel,
}: ViewNameFormProps) {
  const { toast } = useToast();
  const [value, setValue] = useState(defaultValue);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function showRefusal(refusal: unknown) {
    setBusy(false);
    if (refusal instanceof ApiError && refusal.status === 409) {
      setError("You already have a view with this name");
    } else {
      toast(apiErrorMessage(refusal, "Failed to save view."), { variant: "error" });
    }
  }

  function commit() {
    const name = value.trim();
    if (!name) {
      onCancel();
      return;
    }
    setBusy(true);
    setError(null);
    void onCommit(name, showRefusal);
  }

  return (
    <div
      role="none"
      className={`view-switcher__form${className ? ` ${className}` : ""}`}
      onClick={(e) => e.stopPropagation()}
    >
      <input
        autoFocus
        className="view-switcher__input"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        disabled={busy}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") commit();
          if (e.key === "Escape") onCancel();
        }}
      />
      {error && (
        <span className="view-switcher__error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function SaveViewButton({ projectId }: ViewSwitcherProps) {
  const { views, capturable, createAndApply } = useViewSwitcherState(projectId);
  const [naming, setNaming] = useState(false);

  if (!views || !capturable) return null;

  if (!naming) {
    if (views.length > 0) return null;
    return (
      <button type="button" className="view-switcher__save" onClick={() => setNaming(true)}>
        <BookmarkPlus size={13} aria-hidden="true" />
        Save view
      </button>
    );
  }

  return (
    <ViewNameForm
      ariaLabel="View name"
      className="view-switcher__form--bar"
      onCommit={async (name, onRefused) => {
        if (await createAndApply(name, onRefused)) setNaming(false);
      }}
      onCancel={() => setNaming(false)}
    />
  );
}

export function ViewSwitcher({ projectId }: ViewSwitcherProps) {
  const { views, currentState, capturable, basePath, tab, navigate, searchParams, createAndApply } =
    useViewSwitcherState(projectId);
  const edit = useWrite(editSavedView);
  const remove = useWrite(deleteSavedView);

  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const activeViewId = searchParams.get("view");
  const activeView = views?.find((v) => v.id === activeViewId) ?? null;
  const isDirty = activeView !== null && !isViewStateEqual(currentState, activeView.state);

  if (!views || views.length === 0) return null;

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setCreating(false);
      setRenamingId(null);
    }
  }

  function applyView(view: SavedView) {
    handleOpenChange(false);
    void navigate(
      `${basePath}/${resolveViewTab(view.state.tab)}?${viewStateToSearch(view.state, view.id)}`
    );
  }

  function clearView() {
    handleOpenChange(false);
    const search = clearViewSearch(searchParams);
    void navigate(`${basePath}/${tab}${search ? `?${search}` : ""}`);
  }

  function handleUpdateActive(view: SavedView) {
    handleOpenChange(false);
    void edit({ view, fields: { state: currentState } });
  }

  function handleDelete(view: SavedView) {
    if (renamingId === view.id) setRenamingId(null);
    void remove({ view });
  }

  const showFooter = creating || (!isDirty && capturable);

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="task-filter-bar__trigger view-switcher__pill">
          <Bookmark size={14} aria-hidden="true" className="shrink-0" />
          <span className="view-switcher__pill-name">{activeView ? activeView.name : "Views"}</span>
          {isDirty && <span className="view-switcher__edited">· Edited</span>}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content className="view-switcher__menu">
        {activeView && (
          <>
            {isDirty && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="dropdown-menu-item"
                  onClick={() => handleUpdateActive(activeView)}
                >
                  <span className="dropdown-menu-item-icon">
                    <RefreshCw size={13} />
                  </span>
                  <span className="view-switcher__action-text">Update “{activeView.name}”</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="dropdown-menu-item"
                  onClick={() => setCreating(true)}
                >
                  <span className="dropdown-menu-item-icon">
                    <BookmarkPlus size={13} />
                  </span>
                  Save as new
                </button>
              </>
            )}
            <button
              type="button"
              role="menuitem"
              className="dropdown-menu-item"
              onClick={clearView}
            >
              <span className="dropdown-menu-item-icon">
                <FilterX size={13} />
              </span>
              Clear view
            </button>
            <DropdownMenu.Divider />
          </>
        )}

        {views.map((view) =>
          renamingId === view.id ? (
            <ViewNameForm
              key={view.id}
              ariaLabel={`New name for ${view.name}`}
              defaultValue={view.name}
              onCommit={async (name, onRefused) => {
                const outcome = await edit({ view, fields: { name } }, onRefused);
                if (outcome.status !== "refused") setRenamingId(null);
              }}
              onCancel={() => setRenamingId(null)}
            />
          ) : (
            <div key={view.id} role="none" className="view-switcher__row">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={view.id === activeView?.id}
                className="dropdown-menu-item view-switcher__row-apply"
                onClick={() => applyView(view)}
              >
                <span
                  className="dropdown-menu-item-icon view-switcher__row-check"
                  aria-hidden="true"
                >
                  {view.id === activeView?.id && <Check size={14} />}
                </span>
                <span className="view-switcher__row-name">{view.name}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="view-switcher__row-action"
                aria-label={`Rename view ${view.name}`}
                onClick={() => setRenamingId(view.id)}
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                role="menuitem"
                className="view-switcher__row-action view-switcher__row-action--danger"
                aria-label={`Delete view ${view.name}`}
                onClick={() => handleDelete(view)}
              >
                <X size={13} />
              </button>
            </div>
          )
        )}

        {showFooter && (
          <>
            <DropdownMenu.Divider />
            {creating ? (
              <ViewNameForm
                ariaLabel="View name"
                onCommit={async (name, onRefused) => {
                  if (await createAndApply(name, onRefused)) handleOpenChange(false);
                }}
                onCancel={() => setCreating(false)}
              />
            ) : (
              <button
                type="button"
                role="menuitem"
                className="dropdown-menu-item"
                onClick={() => setCreating(true)}
              >
                <span className="dropdown-menu-item-icon">
                  <BookmarkPlus size={13} />
                </span>
                Save current as view
              </button>
            )}
          </>
        )}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
}
