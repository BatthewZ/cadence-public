import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { Toast, type ToastAction, type ToastVariant } from "./Toast";
import { ToastLayer } from "./ToastLayer";

type ToastOptions = {
  variant?: ToastVariant;
  title?: string;
  duration?: number;
  action?: ToastAction;
};

type ToastApi = {
  toast: (message: string, options?: ToastOptions) => string;
  dismiss: (id: string) => void;
  dismissAll: () => void;
};

type ToastEntry = {
  id: string;
  message: string;
  variant: ToastVariant;
  title?: string;
  action?: ToastAction;
  duration: number;
  dismissing: boolean;
};

export const DISMISS_ANIMATION_MS = 300;
const DEFAULT_DURATION_MS = 5000;
const MAX_VISIBLE = 5;

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const startDismiss = useCallback((id: string) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, dismissing: true } : t)));
    const removeTimer = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      timersRef.current.delete(id);
    }, DISMISS_ANIMATION_MS);
    timersRef.current.set(`${id}-remove`, removeTimer);
  }, []);

  const stopWaiting = useCallback((id: string) => {
    clearTimeout(timersRef.current.get(id));
    timersRef.current.delete(id);
  }, []);

  const dismissAfter = useCallback(
    (id: string, duration: number) => {
      stopWaiting(id);
      if (duration <= 0) return;
      const timer = setTimeout(() => {
        timersRef.current.delete(id);
        startDismiss(id);
      }, duration);
      timersRef.current.set(id, timer);
    },
    [startDismiss, stopWaiting]
  );

  const dismiss = useCallback(
    (id: string) => {
      stopWaiting(id);
      startDismiss(id);
    },
    [startDismiss, stopWaiting]
  );

  const dismissAll = useCallback(() => {
    for (const [, timer] of timersRef.current) {
      clearTimeout(timer);
    }
    timersRef.current.clear();
    setToasts((prev) => prev.map((t) => ({ ...t, dismissing: true })));
    setTimeout(() => setToasts([]), DISMISS_ANIMATION_MS);
  }, []);

  const toast = useCallback(
    (message: string, options?: ToastOptions) => {
      const id = crypto.randomUUID();
      const variant = options?.variant ?? "info";
      const duration = options?.duration ?? DEFAULT_DURATION_MS;

      const entry: ToastEntry = {
        id,
        message,
        variant,
        title: options?.title,
        action: options?.action,
        duration,
        dismissing: false,
      };

      setToasts((prev) => {
        const next = [entry, ...prev];
        if (next.length > MAX_VISIBLE) {
          const oldest = next[next.length - 1];
          setTimeout(() => startDismiss(oldest.id), 0);
        }
        return next;
      });

      dismissAfter(id, duration);

      return id;
    },
    [dismissAfter, startDismiss]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const [, timer] of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const api: ToastApi = { toast, dismiss, dismissAll };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastLayer newest={toasts[0]?.id}>
        {toasts.map((t) => (
          <Toast
            key={t.id}
            variant={t.variant}
            title={t.title}
            action={t.action}
            dismissing={t.dismissing}
            onDismiss={() => dismiss(t.id)}
            onFocus={() => stopWaiting(t.id)}
            onBlur={() => {
              if (!t.dismissing) dismissAfter(t.id, t.duration);
            }}
          >
            {t.message}
          </Toast>
        ))}
      </ToastLayer>
    </ToastContext.Provider>
  );
}
