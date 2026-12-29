import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  clearNotifications,
  fetchNotifications,
  markNotificationsRead,
  postNotification,
} from "@/shared/api/notifications";
import { useOptionalServerEvent } from "@/shared/events/serverEvents";
import { desktopWants, showDesktopNotification, useDesktopNotifier } from "./desktopNotifications";
import { NotificationContainer } from "./NotificationContainer";
import {
  MAX_VISIBLE_TOASTS,
  NOTIFICATION_DURATION_MS,
  NotificationsActionsContext,
  NotificationsContext,
  upsertNotification,
  type NotificationActionFor,
  type NotifyOptions,
  type Toast,
  type ToastAction,
} from "./notifications";
import type { NotificationRecord, NotificationVariant } from "@/shared/types";
import { useToastTimers } from "./useToastTimers";
import { useLatestRef } from "@/shared/hooks/useLatestRef";

const HISTORY_QUERY_KEY = ["notifications"] as const;

/** Enough for a working session; the oldest reversible operations fall off first. */
const UNDO_STACK_LIMIT = 20;

/** Long enough to notice a mistake and reach the button. */
const UNDO_TOAST_DURATION_MS = 8000;

interface UndoEntry {
  id: string;
  message: string;
  run: () => Promise<boolean>;
  /** The toast offering it, closed once it runs from anywhere. */
  toastId?: string;
}

interface ActionProviderEntry {
  actionFor: NotificationActionFor;
  priority: number;
}

const NO_HISTORY: NotificationRecord[] = [];

function createToastId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `notification-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [providers, setProviders] = useState<ReadonlyMap<string, ActionProviderEntry>>(
    () => new Map(),
  );

  const provideActions = useCallback(
    (key: string, provider: NotificationActionFor | null, priority = 0) => {
      setProviders((current) => {
        const existing = current.get(key);
        if (provider === null) {
          if (!existing) return current;
          const next = new Map(current);
          next.delete(key);
          return next;
        }
        if (existing && existing.actionFor === provider && existing.priority === priority) {
          return current;
        }
        const next = new Map(current);
        next.set(key, { actionFor: provider, priority });
        return next;
      });
    },
    [],
  );

  const orderedProviders = useMemo(
    () => [...providers.values()].sort((a, b) => b.priority - a.priority),
    [providers],
  );

  // The session's reversible operations, newest last; each runs at most once.
  const undoStackRef = useRef<UndoEntry[]>([]);
  // History rows keep their Undo through the record the POST returned.
  const [undoByRecord, setUndoByRecord] = useState<ReadonlyMap<string, string>>(() => new Map());
  const forgetRecordUndos = useCallback((entryIds: readonly string[]) => {
    setUndoByRecord((current) => {
      const next = new Map([...current].filter(([, id]) => !entryIds.includes(id)));
      return next.size === current.size ? current : next;
    });
  }, []);

  // Missed frames are not replayed, so re-read on mount, reconnect, focus and panel open.
  const historyQuery = useQuery({
    queryKey: HISTORY_QUERY_KEY,
    queryFn: ({ signal }) => fetchNotifications(signal),
    meta: { pushFed: true },
  });
  const history = historyQuery.data ?? NO_HISTORY;
  const { refetch: refetchHistory } = historyQuery;

  const setHistory = useCallback(
    (update: (current: NotificationRecord[]) => NotificationRecord[]) =>
      queryClient.setQueryData<NotificationRecord[]>(HISTORY_QUERY_KEY, (current) =>
        update(current ?? NO_HISTORY),
      ),
    [queryClient],
  );

  // Collapse and cap decisions read committed toasts, never the value inside a state updater.
  const toastsRef = useRef<Toast[]>([]);
  const panelOpenRef = useLatestRef(panelOpen);
  const desktopRef = useLatestRef(useDesktopNotifier());

  const applyToasts = useCallback((next: Toast[]) => {
    toastsRef.current = next;
    setToasts(next);
  }, []);

  const timers = useToastTimers();

  const removeToast = useCallback(
    (id: string) => {
      timers.cancel(id);
      applyToasts(toastsRef.current.filter((toast) => toast.id !== id));
    },
    [applyToasts, timers],
  );

  const dismiss = useCallback(
    (id: string) => {
      const target = toastsRef.current.find((toast) => toast.id === id);
      if (!target || target.exiting) return;
      if (!timers.armExit(id, removeToast)) return;

      applyToasts(
        toastsRef.current.map((toast) => (toast.id === id ? { ...toast, exiting: true } : toast)),
      );
    },
    [applyToasts, removeToast, timers],
  );

  /** Runs an undo once, closing its toast and history button; null when it already ran. */
  const takeUndo = useCallback(
    (entryId: string): Promise<boolean> | null => {
      const entry = undoStackRef.current.find((candidate) => candidate.id === entryId);
      if (!entry) return null;
      undoStackRef.current = undoStackRef.current.filter((candidate) => candidate !== entry);
      forgetRecordUndos([entryId]);
      if (entry.toastId) dismiss(entry.toastId);
      return entry.run();
    },
    [dismiss, forgetRecordUndos],
  );

  const actionFor = useCallback(
    (record: NotificationRecord, arriving = false) => {
      const undoId = undoByRecord.get(record.id);
      if (undoId !== undefined) return { label: "Undo", run: () => void takeUndo(undoId) };
      for (const { actionFor: resolve } of orderedProviders) {
        const action = resolve(record, arriving);
        if (action) return action;
      }
      return undefined;
    },
    [orderedProviders, takeUndo, undoByRecord],
  );

  const pushToast = useCallback(
    (
      message: string,
      variant: NotificationVariant,
      action?: ToastAction,
      durationMs = NOTIFICATION_DURATION_MS[variant],
    ): string | undefined => {
      // An open panel already lists what arrives, so a toast would only cover the list.
      if (panelOpenRef.current) return undefined;

      // A toast with an action stands alone: merged, a repeat would run the first one's action.
      const existing = action
        ? undefined
        : toastsRef.current.find(
            (toast) =>
              !toast.exiting &&
              !toast.action &&
              toast.variant === variant &&
              toast.message === message,
          );

      if (existing) {
        applyToasts(
          toastsRef.current.map((toast) =>
            toast.id === existing.id ? { ...toast, count: toast.count + 1 } : toast,
          ),
        );
        timers.schedule(existing.id, durationMs, dismiss);
        return existing.id;
      }

      const id = createToastId();
      const next = [...toastsRef.current, { id, message, variant, action, count: 1, durationMs }];
      applyToasts(next);
      timers.schedule(id, durationMs, dismiss);

      // An error waits to be read, so the oldest of the others make room first.
      const others = next.filter((toast) => !toast.exiting && toast.id !== id);
      const excess = others.length + 1 - MAX_VISIBLE_TOASTS;
      const evictable = [
        ...others.filter((toast) => toast.variant !== "danger"),
        ...others.filter((toast) => toast.variant === "danger"),
      ];
      for (const stale of evictable.slice(0, Math.max(0, excess))) dismiss(stale.id);
      return id;
    },
    [applyToasts, dismiss, panelOpenRef, timers],
  );

  const notify = useCallback(
    ({ message, variant, action, undo }: NotifyOptions) => {
      const trimmed = message.trim();
      if (!trimmed) return;

      const entry: UndoEntry | null = undo
        ? { id: createToastId(), message: trimmed, run: undo }
        : null;
      if (entry) {
        const stack = [...undoStackRef.current, entry];
        const dropped = stack.slice(0, Math.max(0, stack.length - UNDO_STACK_LIMIT));
        undoStackRef.current = stack.slice(dropped.length);
        if (dropped.length > 0) forgetRecordUndos(dropped.map((old) => old.id));
        entry.toastId = pushToast(
          trimmed,
          variant,
          { label: "Undo", run: () => void takeUndo(entry.id) },
          UNDO_TOAST_DURATION_MS,
        );
      } else {
        pushToast(trimmed, variant, action);
      }
      // Only this tab shows the toast, so it is the one to mirror it while unseen.
      if (desktopWants(desktopRef.current, variant) && !document.hasFocus()) {
        showDesktopNotification(createToastId(), trimmed);
      }

      // The toast must outlive a failed POST: most danger toasts report the backend being down.
      void postNotification(trimmed, variant)
        .then((record) => {
          setHistory((current) => upsertNotification(current, record));
          if (!entry || !undoStackRef.current.includes(entry)) return;
          setUndoByRecord((current) => new Map(current).set(record.id, entry.id));
        })
        .catch(() => {});
    },
    [desktopRef, forgetRecordUndos, pushToast, setHistory, takeUndo],
  );

  const undoLast = useCallback(() => {
    const entry = undoStackRef.current.at(-1);
    const running = entry ? takeUndo(entry.id) : null;
    if (!entry || !running) return false;
    // Only once it worked: a failed undo has already said why.
    void running.then((ok) => {
      if (ok) pushToast(`Undone: ${entry.message}`, "success");
    });
    return true;
  }, [pushToast, takeUndo]);

  useOptionalServerEvent((event) => {
    if (event.type !== "notification") return;

    setHistory((current) => upsertNotification(current, event.notification));
    // A client toast already showed in the tab that raised it, and is not this tab's business.
    if (event.notification.source === "job") {
      const { id, count, message, variant } = event.notification;
      pushToast(message, variant, actionFor(event.notification, true));
      // Every tab hears it; the notifier alone mirrors it, and only when no tab is focused.
      const desktop = desktopRef.current;
      if (desktopWants(desktop, variant) && desktop.notifier && !document.hasFocus()) {
        showDesktopNotification(`${id}:${count}`, message);
      }
    }
  });

  const refreshHistory = useCallback(() => {
    void refetchHistory();
  }, [refetchHistory]);

  const markAllRead = useCallback(() => {
    setHistory((current) =>
      current.map((entry) =>
        entry.read_at ? entry : { ...entry, read_at: new Date().toISOString() },
      ),
    );
    void markNotificationsRead()
      .then((saved) => setHistory(() => saved))
      .catch(() => {});
  }, [setHistory]);

  const clearHistory = useCallback(() => {
    setHistory(() => []);
    void clearNotifications()
      .then((saved) => setHistory(() => saved))
      .catch(() => {});
  }, [setHistory]);

  const unreadResults = useMemo(
    () => history.filter((entry) => entry.source === "job" && !entry.read_at),
    [history],
  );

  const actionsValue = useMemo(
    () => ({
      notify,
      dismiss,
      provideActions,
      undoLast,
    }),
    [notify, dismiss, provideActions, undoLast],
  );

  const value = useMemo(
    () => ({
      ...actionsValue,
      history,
      unreadResults,
      panelOpen,
      setPanelOpen,
      markAllRead,
      clearHistory,
      refreshHistory,
      actionFor,
    }),
    [
      actionsValue,
      history,
      unreadResults,
      panelOpen,
      markAllRead,
      clearHistory,
      refreshHistory,
      actionFor,
    ],
  );

  return (
    <NotificationsActionsContext.Provider value={actionsValue}>
      <NotificationsContext.Provider value={value}>
        {children}
        <NotificationContainer
          toasts={toasts}
          onDismiss={dismiss}
          onRemove={removeToast}
          onPauseAutoDismiss={timers.pause}
          onResumeAutoDismiss={timers.resume}
        />
      </NotificationsContext.Provider>
    </NotificationsActionsContext.Provider>
  );
}
