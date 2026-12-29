import { type LucideIcon, Menu, PanelLeft, PanelLeftClose } from "lucide-react";
import {
  type ComponentPropsWithRef,
  createContext,
  forwardRef,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useLocation } from "react-router-dom";

import { useClickOutside } from "@/web/hooks/use-click-outside";
import { useFocusTrap } from "@/web/hooks/use-focus-trap";
import { mergeRefs } from "@/web/util/merge-refs";
import { cn } from "@/web/util/style/style";

import { Portal } from "./Portal";
import { Tooltip } from "./Tooltip";

interface AppShellContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
  isMobile: boolean;
  sidebarId: string;
}

const AppShellContext = createContext<AppShellContextValue | null>(null);

export function useAppShell() {
  const ctx = useContext(AppShellContext);
  if (!ctx) throw new Error("AppShell compound components must be used within <AppShell>");
  return ctx;
}

export function useOptionalAppShell(): AppShellContextValue | null {
  return useContext(AppShellContext);
}

type AppShellRootProps = {
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultCollapsed?: boolean;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  children: ReactNode;
} & Omit<ComponentPropsWithRef<"div">, "children">;

const AppShellRoot = forwardRef<HTMLDivElement, AppShellRootProps>(function AppShellRoot(
  {
    defaultOpen = false,
    open: openProp,
    onOpenChange,
    defaultCollapsed = false,
    collapsed: collapsedProp,
    onCollapsedChange,
    className,
    children,
    ...props
  },
  ref
) {
  const [openInternal, setOpenInternal] = useState(() => {
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches) {
      return false;
    }
    return defaultOpen;
  });
  const open = openProp ?? openInternal;
  const setOpen = useCallback(
    (val: boolean) => {
      setOpenInternal(val);
      onOpenChange?.(val);
    },
    [onOpenChange]
  );

  const [collapsedInternal, setCollapsedInternal] = useState(defaultCollapsed);
  const collapsed = collapsedProp ?? collapsedInternal;
  const setCollapsed = useCallback(
    (val: boolean) => {
      setCollapsedInternal(val);
      onCollapsedChange?.(val);
    },
    [onCollapsedChange]
  );

  const [isMobile, setIsMobile] = useState(false);
  const sidebarId = `app-shell-sidebar-${useId()}`;

  useEffect(() => {
    const mql = window.matchMedia("(max-width: 639px)");
    const handler = (e: MediaQueryListEvent | MediaQueryList) => setIsMobile(e.matches);
    handler(mql);
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, []);

  const location = useLocation();
  const [prevPathname, setPrevPathname] = useState(location.pathname);
  if (prevPathname !== location.pathname) {
    setPrevPathname(location.pathname);
    if (isMobile && open) setOpen(false);
  }

  const ctx = useMemo(
    () => ({ open, setOpen, collapsed, setCollapsed, isMobile, sidebarId }),
    [open, setOpen, collapsed, setCollapsed, isMobile, sidebarId]
  );

  return (
    <AppShellContext.Provider value={ctx}>
      <div ref={ref} className={cn("app-shell", className)} {...props}>
        {children}
      </div>
    </AppShellContext.Provider>
  );
});

const AppShellNavbar = forwardRef<HTMLElement, ComponentPropsWithRef<"header">>(
  function AppShellNavbar({ className, ...props }, ref) {
    return (
      <header ref={ref} className={cn("app-shell-navbar", className)} role="banner" {...props} />
    );
  }
);

const AppShellBrand = forwardRef<HTMLDivElement, ComponentPropsWithRef<"div">>(
  function AppShellBrand({ className, ...props }, ref) {
    return <div ref={ref} className={cn("app-shell-brand", className)} {...props} />;
  }
);

const AppShellNavbarActions = forwardRef<HTMLDivElement, ComponentPropsWithRef<"div">>(
  function AppShellNavbarActions({ className, ...props }, ref) {
    return <div ref={ref} className={cn("app-shell-navbar-actions", className)} {...props} />;
  }
);

const AppShellToggle = forwardRef<HTMLButtonElement, Omit<ComponentPropsWithRef<"button">, "type">>(
  function AppShellToggle({ className, children, ...props }, ref) {
    const { open, setOpen, collapsed, setCollapsed, isMobile, sidebarId } = useAppShell();

    function handleClick() {
      if (isMobile) {
        setOpen(!open);
      } else {
        setCollapsed(!collapsed);
      }
    }

    const Icon = isMobile ? Menu : collapsed ? PanelLeft : PanelLeftClose;

    return (
      <button
        ref={ref}
        type="button"
        className={cn("app-shell-toggle", className)}
        onClick={handleClick}
        aria-expanded={isMobile ? open : !collapsed}
        aria-controls={sidebarId}
        aria-label={
          isMobile
            ? open
              ? "Close navigation"
              : "Open navigation"
            : collapsed
              ? "Expand sidebar"
              : "Collapse sidebar"
        }
        {...props}
      >
        {children ?? <Icon size={20} />}
      </button>
    );
  }
);

type AppShellSidebarProps = Omit<ComponentPropsWithRef<"aside">, "role">;

const AppShellSidebar = forwardRef<HTMLElement, AppShellSidebarProps>(function AppShellSidebar(
  { className, children, ...props },
  forwardedRef
) {
  const { open, setOpen, collapsed, isMobile, sidebarId } = useAppShell();
  const sidebarRef = useRef<HTMLElement>(null);
  const merged = useMemo(() => mergeRefs(forwardedRef, sidebarRef), [forwardedRef, sidebarRef]);

  useClickOutside(sidebarRef, () => setOpen(false), isMobile && open);
  useFocusTrap(sidebarRef, isMobile && open);

  useEffect(() => {
    if (!isMobile || !open) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [isMobile, open, setOpen]);

  if (isMobile) {
    if (!open) return null;
    return (
      <Portal>
        <div className="app-shell-scrim" aria-hidden="true" onClick={() => setOpen(false)} />
        <aside
          ref={merged}
          id={sidebarId}
          role="navigation"
          aria-label="Main navigation"
          aria-modal="true"
          className={cn("app-shell-sidebar-mobile", className)}
          {...props}
        >
          {children}
        </aside>
      </Portal>
    );
  }

  return (
    <aside
      ref={merged}
      id={sidebarId}
      role="navigation"
      aria-label="Main navigation"
      data-collapsed={collapsed || undefined}
      className={cn("app-shell-sidebar", className)}
      {...props}
    >
      {children}
    </aside>
  );
});

type SidebarSectionProps = {
  title?: string;
} & ComponentPropsWithRef<"div">;

const AppShellSidebarSection = forwardRef<HTMLDivElement, SidebarSectionProps>(
  function AppShellSidebarSection({ title, className, children, ...props }, ref) {
    return (
      <div ref={ref} className={cn("app-shell-sidebar-section", className)} {...props}>
        {title && <div className="app-shell-sidebar-section-title">{title}</div>}
        {children}
      </div>
    );
  }
);

type SidebarLinkProps = {
  to: string;
  icon?: LucideIcon;
  end?: boolean;
  label?: string;
  children: ReactNode;
} & Omit<ComponentPropsWithRef<"a">, "href" | "children">;

const AppShellSidebarLink = forwardRef<HTMLAnchorElement, SidebarLinkProps>(
  function AppShellSidebarLink({ to, icon: Icon, end, label, className, children, ...props }, ref) {
    const { collapsed, isMobile } = useAppShell();
    const { pathname } = useLocation();

    const isActive = end
      ? pathname === to
      : to === "/"
        ? pathname === "/"
        : pathname === to || pathname.startsWith(to + "/");
    const showCollapsed = collapsed && !isMobile;

    const ariaLabel = label ?? (typeof children === "string" ? children : undefined);

    const link = (
      <Link
        ref={ref}
        to={to}
        className={cn("app-shell-sidebar-link", className)}
        data-active={isActive || undefined}
        aria-current={isActive ? "page" : undefined}
        aria-label={ariaLabel}
        {...props}
      >
        {Icon && <Icon className="app-shell-sidebar-link-icon" />}
        <span className="app-shell-sidebar-link-label">{children}</span>
      </Link>
    );

    if (showCollapsed) {
      return <Tooltip content={children}>{link}</Tooltip>;
    }

    return link;
  }
);

const AppShellMain = forwardRef<HTMLDivElement, ComponentPropsWithRef<"div">>(function AppShellMain(
  { className, ...props },
  ref
) {
  return <div ref={ref} className={cn("app-shell-main", className)} {...props} />;
});

export const AppShell = Object.assign(AppShellRoot, {
  Navbar: AppShellNavbar,
  Brand: AppShellBrand,
  NavbarActions: AppShellNavbarActions,
  Toggle: AppShellToggle,
  Sidebar: AppShellSidebar,
  SidebarSection: AppShellSidebarSection,
  SidebarLink: AppShellSidebarLink,
  Main: AppShellMain,
});
