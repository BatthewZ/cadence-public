import { ChevronRight } from "lucide-react";
import {
  cloneElement,
  type ComponentPropsWithRef,
  createContext,
  forwardRef,
  isValidElement,
  type ReactElement,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  FloatingFocusManager,
  FloatingPortal,
  type Placement,
  safePolygon,
  useClick,
  useDismiss,
  useFloating,
  useHover,
  useInteractions,
  useListNavigation,
  useRole,
  useTransitionStyles,
  useTypeahead,
} from "@/web/hooks/use-floating";
import { mergeRefs } from "@/web/util/merge-refs";
import { cn } from "@/web/util/style/style";

interface DropdownMenuContextValue {
  open: boolean;
  setOpen: (v: boolean) => void;
  refs: ReturnType<typeof useFloating>["refs"];
  floatingStyles: React.CSSProperties;
  context: ReturnType<typeof useFloating>["context"];
  getReferenceProps: ReturnType<typeof useInteractions>["getReferenceProps"];
  getFloatingProps: ReturnType<typeof useInteractions>["getFloatingProps"];
  getItemProps: ReturnType<typeof useInteractions>["getItemProps"];
  listRef: React.MutableRefObject<(HTMLElement | null)[]>;
  listContentRef: React.MutableRefObject<(string | null)[]>;
  activeIndex: number | null;
  menuId: string;
}

const DropdownMenuContext = createContext<DropdownMenuContextValue | null>(null);

function useDropdownMenuContext() {
  const ctx = useContext(DropdownMenuContext);
  if (!ctx) throw new Error("DropdownMenu compound components must be used within <DropdownMenu>");
  return ctx;
}

interface DropdownMenuRootProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultOpen?: boolean;
  placement?: Placement;
  children: React.ReactNode;
}

function DropdownMenuRoot({
  open: controlledOpen,
  onOpenChange,
  defaultOpen = false,
  placement = "bottom-start",
  children,
}: DropdownMenuRootProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const menuId = useId();

  const handleOpenChange = useCallback(
    (v: boolean) => {
      if (!isControlled) setUncontrolledOpen(v);
      onOpenChange?.(v);
    },
    [isControlled, onOpenChange]
  );

  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const listRef = useRef<(HTMLElement | null)[]>([]);
  const listContentRef = useRef<(string | null)[]>([]);

  const { refs, floatingStyles, context } = useFloating({
    placement,
    offsetPx: 4,
    open,
    onOpenChange: handleOpenChange,
  });

  const click = useClick(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: "menu" });
  const listNavigation = useListNavigation(context, {
    listRef,
    activeIndex,
    onNavigate: setActiveIndex,
    loop: true,
  });
  const typeahead = useTypeahead(context, {
    listRef: listContentRef,
    activeIndex,
    onMatch: setActiveIndex,
  });

  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions([
    click,
    dismiss,
    role,
    listNavigation,
    typeahead,
  ]);

  const value = useMemo(
    () => ({
      open,
      setOpen: handleOpenChange,
      refs,
      floatingStyles,
      context,
      getReferenceProps,
      getFloatingProps,
      getItemProps,
      listRef,
      listContentRef,
      activeIndex,
      menuId,
    }),
    [
      open,
      handleOpenChange,
      refs,
      floatingStyles,
      context,
      getReferenceProps,
      getFloatingProps,
      getItemProps,
      activeIndex,
      menuId,
    ]
  );

  return <DropdownMenuContext.Provider value={value}>{children}</DropdownMenuContext.Provider>;
}

type DropdownMenuTriggerProps = ComponentPropsWithRef<"button"> & {
  asChild?: boolean;
};

const DropdownMenuTrigger = forwardRef<HTMLButtonElement, DropdownMenuTriggerProps>(
  function DropdownMenuTrigger({ children, className, asChild = false, ...props }, ref) {
    const { open, refs, getReferenceProps, menuId } = useDropdownMenuContext();
    const triggerProps = {
      // eslint-disable-next-line react-hooks/refs -- mergeRefs defers ref assignment to the returned callback
      ref: mergeRefs(ref, refs.setReference),
      "aria-expanded": open,
      "aria-haspopup": "menu" as const,
      "aria-controls": open ? menuId : undefined,
      ...getReferenceProps(props),
    };

    if (asChild && isValidElement(children)) {
      return cloneElement(children as ReactElement<Record<string, unknown>>, {
        ...triggerProps,
        className: cn(
          (children.props as Record<string, unknown>).className as string | undefined,
          className
        ),
      });
    }

    return (
      <button className={cn("dropdown-menu-trigger", className)} {...triggerProps}>
        {children}
      </button>
    );
  }
);

type DropdownMenuContentProps = ComponentPropsWithRef<"div">;

const DropdownMenuContent = forwardRef<HTMLDivElement, DropdownMenuContentProps>(
  function DropdownMenuContent({ children, className, style, ...props }, ref) {
    const { refs, floatingStyles, context, getFloatingProps, menuId } = useDropdownMenuContext();

    const { isMounted, styles: transitionStyles } = useTransitionStyles(context, {
      duration: 150,
      initial: { opacity: 0 },
    });

    if (!isMounted) return null;

    return (
      <FloatingPortal>
        <FloatingFocusManager context={context} initialFocus={-1}>
          <div
            ref={mergeRefs(ref, refs.setFloating)}
            id={menuId}
            className={cn("dropdown-menu-content", className)}
            style={{ ...floatingStyles, ...transitionStyles, ...style }}
            {...getFloatingProps(props)}
          >
            {children}
          </div>
        </FloatingFocusManager>
      </FloatingPortal>
    );
  }
);

interface DropdownMenuItemProps extends Omit<ComponentPropsWithRef<"button">, "onSelect"> {
  index: number;
  icon?: React.ReactNode;
  disabled?: boolean;
  variant?: "default" | "danger";
  onSelect?: () => void;
}

const DropdownMenuItem = forwardRef<HTMLButtonElement, DropdownMenuItemProps>(
  function DropdownMenuItem(
    { children, className, index, icon, disabled = false, variant = "default", onSelect, ...props },
    ref
  ) {
    const { setOpen, getItemProps, listRef, listContentRef, activeIndex } =
      useDropdownMenuContext();

    const handleSelect = useCallback(() => {
      if (disabled) return;
      onSelect?.();
      setOpen(false);
    }, [disabled, onSelect, setOpen]);

    const itemRef = useCallback(
      (node: HTMLButtonElement | null) => {
        listRef.current[index] = node;
        listContentRef.current[index] = node?.textContent ?? null;
      },
      [listRef, listContentRef, index]
    );

    return (
      <button
        ref={mergeRefs(ref, itemRef)}
        role="menuitem"
        className={cn(
          "dropdown-menu-item",
          variant === "danger" && "dropdown-menu-item--danger",
          className
        )}
        aria-disabled={disabled || undefined}
        tabIndex={activeIndex === index ? 0 : -1}
        {...getItemProps({
          ...props,
          onClick(e: React.MouseEvent<HTMLButtonElement>) {
            props.onClick?.(e);
            handleSelect();
          },
        })}
      >
        {icon && <span className="dropdown-menu-item-icon">{icon}</span>}
        {children}
      </button>
    );
  }
);

type DropdownMenuDividerProps = ComponentPropsWithRef<"hr">;

const DropdownMenuDivider = forwardRef<HTMLHRElement, DropdownMenuDividerProps>(
  function DropdownMenuDivider({ className, ...props }, ref) {
    return (
      <hr
        ref={ref}
        role="separator"
        className={cn("dropdown-menu-divider", className)}
        {...props}
      />
    );
  }
);

type DropdownMenuLabelProps = ComponentPropsWithRef<"span">;

const DropdownMenuLabel = forwardRef<HTMLSpanElement, DropdownMenuLabelProps>(
  function DropdownMenuLabel({ children, className, ...props }, ref) {
    return (
      <span
        ref={ref}
        role="presentation"
        className={cn("dropdown-menu-label", className)}
        {...props}
      >
        {children}
      </span>
    );
  }
);

interface DropdownMenuSubContextValue {
  open: boolean;
  setOpen: (v: boolean) => void;
  refs: ReturnType<typeof useFloating>["refs"];
  floatingStyles: React.CSSProperties;
  context: ReturnType<typeof useFloating>["context"];
  getReferenceProps: ReturnType<typeof useInteractions>["getReferenceProps"];
  getFloatingProps: ReturnType<typeof useInteractions>["getFloatingProps"];
  getItemProps: ReturnType<typeof useInteractions>["getItemProps"];
  listRef: React.MutableRefObject<(HTMLElement | null)[]>;
  listContentRef: React.MutableRefObject<(string | null)[]>;
  activeIndex: number | null;
  subMenuId: string;
}

const DropdownMenuSubContext = createContext<DropdownMenuSubContextValue | null>(null);

function useDropdownMenuSubContext() {
  const ctx = useContext(DropdownMenuSubContext);
  if (!ctx)
    throw new Error("DropdownMenu.SubTrigger/SubContent must be used within <DropdownMenu.Sub>");
  return ctx;
}

interface DropdownMenuSubProps {
  children: React.ReactNode;
}

function DropdownMenuSub({ children }: DropdownMenuSubProps) {
  const [open, setOpen] = useState(false);
  const subMenuId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const listRef = useRef<(HTMLElement | null)[]>([]);
  const listContentRef = useRef<(string | null)[]>([]);

  const { refs, floatingStyles, context } = useFloating({
    placement: "right-start" as Placement,
    offsetPx: -4,
    open,
    onOpenChange: setOpen,
  });

  const hover = useHover(context, {
    enabled: true,
    delay: { open: 75, close: 150 },
    handleClose: safePolygon({ blockPointerEvents: true }),
  });
  const click = useClick(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: "menu" });
  const listNavigation = useListNavigation(context, {
    listRef,
    activeIndex,
    onNavigate: setActiveIndex,
    loop: true,
  });
  const typeahead = useTypeahead(context, {
    listRef: listContentRef,
    activeIndex,
    onMatch: setActiveIndex,
  });

  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions([
    hover,
    click,
    dismiss,
    role,
    listNavigation,
    typeahead,
  ]);

  const value = useMemo(
    () => ({
      open,
      setOpen,
      refs,
      floatingStyles,
      context,
      getReferenceProps,
      getFloatingProps,
      getItemProps,
      listRef,
      listContentRef,
      activeIndex,
      subMenuId,
    }),
    [
      open,
      setOpen,
      refs,
      floatingStyles,
      context,
      getReferenceProps,
      getFloatingProps,
      getItemProps,
      activeIndex,
      subMenuId,
    ]
  );

  return (
    <DropdownMenuSubContext.Provider value={value}>{children}</DropdownMenuSubContext.Provider>
  );
}

interface DropdownMenuSubTriggerProps extends Omit<ComponentPropsWithRef<"button">, "onSelect"> {
  icon?: React.ReactNode;
}

const DropdownMenuSubTrigger = forwardRef<HTMLButtonElement, DropdownMenuSubTriggerProps>(
  function DropdownMenuSubTrigger({ children, className, icon, ...props }, ref) {
    const { open, refs, getReferenceProps, subMenuId } = useDropdownMenuSubContext();

    return (
      <button
        ref={mergeRefs(ref, refs.setReference)}
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? subMenuId : undefined}
        className={cn(
          "dropdown-menu-item dropdown-menu-sub-trigger",
          open && "dropdown-menu-sub-trigger--open",
          className
        )}
        {...getReferenceProps(props)}
      >
        {icon && <span className="dropdown-menu-item-icon">{icon}</span>}
        <span className="flex-1 text-left">{children}</span>
        <ChevronRight size={14} className="text-fg-muted ml-auto shrink-0" />
      </button>
    );
  }
);

type DropdownMenuSubContentProps = ComponentPropsWithRef<"div">;

const DropdownMenuSubContent = forwardRef<HTMLDivElement, DropdownMenuSubContentProps>(
  function DropdownMenuSubContent({ children, className, style, ...props }, ref) {
    const { refs, floatingStyles, context, getFloatingProps, subMenuId } =
      useDropdownMenuSubContext();

    const { isMounted, styles: transitionStyles } = useTransitionStyles(context, {
      duration: 120,
      initial: { opacity: 0 },
    });

    if (!isMounted) return null;

    return (
      <FloatingPortal>
        <FloatingFocusManager context={context} initialFocus={-1} modal={false}>
          <div
            ref={mergeRefs(ref, refs.setFloating)}
            id={subMenuId}
            className={cn("dropdown-menu-content", className)}
            style={{ ...floatingStyles, ...transitionStyles, ...style }}
            {...getFloatingProps(props)}
          >
            {children}
          </div>
        </FloatingFocusManager>
      </FloatingPortal>
    );
  }
);

interface DropdownMenuSubItemProps extends Omit<ComponentPropsWithRef<"button">, "onSelect"> {
  index: number;
  icon?: React.ReactNode;
  disabled?: boolean;
  variant?: "default" | "danger";
  onSelect?: () => void;
}

const DropdownMenuSubItem = forwardRef<HTMLButtonElement, DropdownMenuSubItemProps>(
  function DropdownMenuSubItem(
    { children, className, index, icon, disabled = false, variant = "default", onSelect, ...props },
    ref
  ) {
    const { setOpen: setRootOpen } = useDropdownMenuContext();
    const {
      setOpen: setSubOpen,
      listRef,
      listContentRef,
      activeIndex,
      getItemProps,
    } = useDropdownMenuSubContext();

    const handleSelect = useCallback(() => {
      if (disabled) return;
      onSelect?.();
      setSubOpen(false);
      setRootOpen(false);
    }, [disabled, onSelect, setSubOpen, setRootOpen]);

    const itemRef = useCallback(
      (node: HTMLButtonElement | null) => {
        listRef.current[index] = node;
        listContentRef.current[index] = node?.textContent ?? null;
      },
      [listRef, listContentRef, index]
    );

    return (
      <button
        ref={mergeRefs(ref, itemRef)}
        role="menuitem"
        className={cn(
          "dropdown-menu-item",
          variant === "danger" && "dropdown-menu-item--danger",
          className
        )}
        aria-disabled={disabled || undefined}
        tabIndex={activeIndex === index ? 0 : -1}
        {...getItemProps({
          ...props,
          onClick(e: React.MouseEvent<HTMLButtonElement>) {
            props.onClick?.(e);
            handleSelect();
          },
        })}
      >
        {icon && <span className="dropdown-menu-item-icon">{icon}</span>}
        {children}
      </button>
    );
  }
);

export const DropdownMenu = Object.assign(DropdownMenuRoot, {
  Trigger: DropdownMenuTrigger,
  Content: DropdownMenuContent,
  Item: DropdownMenuItem,
  Divider: DropdownMenuDivider,
  Label: DropdownMenuLabel,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  SubItem: DropdownMenuSubItem,
});
