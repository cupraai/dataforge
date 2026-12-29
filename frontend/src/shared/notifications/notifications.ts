import { createContext, useContext, useEffect } from "react";
import { DURATION_MOVE_MS } from "@/shared/lib/motion";
import { iconCircleAlert, iconCircleCheck, iconTriangleAlert, type AppIcon } from "@/shared/icons";
import type { NotificationRecord, NotificationVariant } from "@/shared/types";

/** A follow-up on the toast itself; the notification history keeps only the message. */
export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: string;
  message: string;
  variant: NotificationVariant;
  action?: ToastAction;
  /** Repeats of the newest identical toast raise this instead of stacking another. */
  count: number;
  durationMs: number;
  exiting?: boolean;
}

export interface NotifyOptions {
  message: string;
  variant: NotificationVariant;
  action?: ToastAction;
  /**
   * Reverses what the message reports. It becomes the toast's Undo, joins the session's undo
   * stack for Ctrl+Z, and stays on the history row until it has run. Resolves false when it
   * failed, having said why, so Ctrl+Z does not also report it undone.
   */
  undo?: () => Promise<boolean>;
}

/**
 * The follow-up for a server notification, such as opening the file an export wrote.
 * `arriving` for a toast: what the notification reports may not have reached the page yet.
 */
export type NotificationActionFor = (
  record: NotificationRecord,
  arriving?: boolean,
) => ToastAction | undefined;

/** Matches the toast exit in `_notifications.scss`. */
export const NOTIFICATION_EXIT_MS = DURATION_MOVE_MS;

export const variantIcons: Record<NotificationVariant, AppIcon> = {
  danger: iconCircleAlert,
  warning: iconTriangleAlert,
  success: iconCircleCheck,
};

export const MAX_VISIBLE_TOASTS = 3;

/** Stays until dismissed: an error that fades while the user looks elsewhere goes unread. */
const PERSISTENT_TOAST_MS = Number.POSITIVE_INFINITY;

//: A success is an acknowledgement, not a message; an error waits to be read.
export const NOTIFICATION_DURATION_MS: Record<NotificationVariant, number> = {
  danger: PERSISTENT_TOAST_MS,
  warning: 6000,
  success: 4000,
};

export interface NotificationsActionsContextValue {
  notify: (options: NotifyOptions) => void;
  dismiss: (id: string) => void;
  /** Higher priority runs first; ties keep registration order. */
  provideActions: (key: string, actionFor: NotificationActionFor | null, priority?: number) => void;
  /** Runs the newest undo still on the session stack; false when there is none. */
  undoLast: () => boolean;
}

export interface NotificationsContextValue extends NotificationsActionsContextValue {
  history: NotificationRecord[];
  /** Job and export outcomes not looked at yet; what the user did in the app is no news. */
  unreadResults: NotificationRecord[];
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  markAllRead: () => void;
  clearHistory: () => void;
  refreshHistory: () => void;
  actionFor: NotificationActionFor;
}

export const NotificationsActionsContext = createContext<NotificationsActionsContextValue | null>(
  null,
);

export const NotificationsContext = createContext<NotificationsContextValue | null>(null);

function useNotifications() {
  const context = useContext(NotificationsContext);
  if (!context) {
    throw new Error("useNotifications must be used within NotificationsProvider");
  }
  return context;
}

function useNotificationActionsContext() {
  const context = useContext(NotificationsActionsContext);
  if (!context) {
    throw new Error("useNotifications must be used within NotificationsProvider");
  }
  return context;
}

export function useNotify() {
  return useNotificationActionsContext().notify;
}

export function useUndoLast() {
  return useNotificationActionsContext().undoLast;
}

export function useNotificationHistory() {
  const {
    history,
    unreadResults,
    panelOpen,
    setPanelOpen,
    markAllRead,
    clearHistory,
    refreshHistory,
    actionFor,
  } = useNotifications();
  return {
    history,
    unreadResults,
    panelOpen,
    setPanelOpen,
    markAllRead,
    clearHistory,
    refreshHistory,
    actionFor,
  };
}

/** Offers a feature's follow-ups on the toasts and rows of what it reported, while mounted. */
export function useNotificationActions(
  key: string,
  actionFor: NotificationActionFor,
  priority = 0,
) {
  const { provideActions } = useNotificationActionsContext();
  useEffect(() => {
    provideActions(key, actionFor, priority);
  }, [provideActions, key, actionFor, priority]);
  useEffect(() => () => provideActions(key, null), [provideActions, key]);
}

export function upsertNotification(
  history: NotificationRecord[],
  record: NotificationRecord,
): NotificationRecord[] {
  const without = history.filter((entry) => entry.id !== record.id);
  return [record, ...without];
}
