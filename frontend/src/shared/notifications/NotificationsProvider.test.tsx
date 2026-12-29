import { memo } from "react";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { NotificationRecord, ServerEvent } from "@/shared/types";
import { ServerEventsContext } from "@/shared/events/serverEvents";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { installFakeEventSource } from "@/test/fakeEventSource";
import * as notificationsApi from "@/shared/api/notifications";
import {
  MAX_VISIBLE_TOASTS,
  NOTIFICATION_DURATION_MS,
  NOTIFICATION_EXIT_MS,
  useNotificationActions,
  useNotificationHistory,
  useNotify,
  useUndoLast,
  type NotificationActionFor,
} from "./notifications";
import { NotificationsProvider } from "./NotificationsProvider";
import { DESKTOP_OFF, DesktopNotifierContext, type DesktopNotifier } from "./desktopNotifications";
import { renderWithQueryClient } from "@/test/queryClient";
import type { clearNotifications, markNotificationsRead } from "@/shared/api/notifications";

vi.mock("@/shared/api/notifications", () => ({
  fetchNotifications: vi.fn<typeof notificationsApi.fetchNotifications>(),
  postNotification: vi.fn<typeof notificationsApi.postNotification>(),
  markNotificationsRead: vi.fn<typeof markNotificationsRead>(),
  clearNotifications: vi.fn<typeof clearNotifications>(),
}));

const fetchNotifications = vi.mocked(notificationsApi.fetchNotifications);
const postNotification = vi.mocked(notificationsApi.postNotification);

const WARNING_MS = NOTIFICATION_DURATION_MS.warning;

function record(overrides: Partial<NotificationRecord> = {}): NotificationRecord {
  return {
    id: "notification-1",
    message: 'Auto-caption completed in "Photos".',
    variant: "success",
    source: "job",
    job_id: "job-1",
    count: 1,
    created_at: "2026-01-01T00:00:00.000Z",
    read_at: null,
    ...overrides,
  };
}

function NotifyButton({
  message,
  variant = "danger",
}: {
  message: string;
  variant?: NotificationRecord["variant"];
}) {
  const notify = useNotify();
  return (
    <button type="button" onClick={() => notify({ message, variant })}>
      {`Notify ${message}`}
    </button>
  );
}

let emit: (event: ServerEvent) => void = () => {};

function renderProvider(children: React.ReactNode, desktop = DESKTOP_OFF) {
  const handlers = new Set<(event: ServerEvent) => void>();
  emit = (event) => {
    for (const handler of handlers) handler(event);
  };

  return renderWithQueryClient(
    <DesktopNotifierContext value={desktop}>
      <ServerEventsContext.Provider
        value={{
          connected: true,
          subscribe: (handler) => {
            handlers.add(handler);
            return () => handlers.delete(handler);
          },
        }}
      >
        <NotificationsProvider>{children}</NotificationsProvider>
      </ServerEventsContext.Provider>
    </DesktopNotifierContext>,
  );
}

function renderWithStream(connected: boolean) {
  const handlers = new Set<(event: ServerEvent) => void>();
  emit = (event) => {
    for (const handler of handlers) handler(event);
  };
  const subscribe = (handler: (event: ServerEvent) => void) => {
    handlers.add(handler);
    return () => handlers.delete(handler);
  };
  const tree = (value: boolean) => (
    <ServerEventsContext.Provider value={{ connected: value, subscribe }}>
      <NotificationsProvider>{null}</NotificationsProvider>
    </ServerEventsContext.Provider>
  );

  const view = renderWithQueryClient(tree(connected));
  return { setConnected: (value: boolean) => view.rerender(tree(value)) };
}

describe("NotificationsProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchNotifications.mockResolvedValue([]);
    postNotification.mockResolvedValue(record({ source: "client" }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("shows a dismissible notification that auto-dismisses with exit animation", () => {
    renderWithQueryClient(
      <NotificationsProvider>
        <NotifyButton message="Move failed" />
      </NotificationsProvider>,
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Move failed");

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    });
    expect(screen.getByRole("alert")).toHaveClass("notifications__toast--exiting");

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_EXIT_MS);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Move failed");

    // An error waits to be read: no countdown runs it out.
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole("alert")).not.toHaveClass("notifications__toast--exiting");
    expect(screen.getByRole("alert").querySelector(".notifications__progress")).toBeNull();
  });

  it("dismisses a warning on its own once its time is up", () => {
    renderWithQueryClient(
      <NotificationsProvider>
        <NotifyButton message="Some files were skipped" variant="warning" />
      </NotificationsProvider>,
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });
    act(() => {
      vi.advanceTimersByTime(WARNING_MS);
    });
    expect(screen.getByRole("status")).toHaveClass("notifications__toast--exiting");

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_EXIT_MS);
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("pauses auto-dismiss while the pointer is over the notification", () => {
    renderWithQueryClient(
      <NotificationsProvider>
        <NotifyButton message="Skipped sunset.png: already in Archive" variant="warning" />
      </NotificationsProvider>,
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });

    const toast = screen.getByRole("status");

    act(() => {
      vi.advanceTimersByTime(WARNING_MS - 2000);
    });
    expect(toast).not.toHaveClass("notifications__toast--exiting");

    act(() => {
      fireEvent.mouseEnter(toast);
    });

    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByRole("status")).not.toHaveClass("notifications__toast--exiting");

    act(() => {
      fireEvent.mouseLeave(toast);
    });

    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(screen.getByRole("status")).not.toHaveClass("notifications__toast--exiting");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("status")).toHaveClass("notifications__toast--exiting");

    act(() => {
      vi.advanceTimersByTime(NOTIFICATION_EXIT_MS);
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("collapses an immediate repeat into a count and restarts its countdown", () => {
    renderWithQueryClient(
      <NotificationsProvider>
        <NotifyButton message="Some files were skipped." variant="warning" />
      </NotificationsProvider>,
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });

    act(() => {
      vi.advanceTimersByTime(WARNING_MS - 1000);
    });

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });

    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByLabelText("Repeated 2 times")).toHaveTextContent("×2");

    act(() => {
      vi.advanceTimersByTime(WARNING_MS - 1);
    });
    expect(screen.getByRole("status")).not.toHaveClass("notifications__toast--exiting");
  });

  it("keeps a repeat that carries its own action apart, so each Undo undoes its own change", () => {
    const first = vi.fn<() => void>();
    const second = vi.fn<() => void>();
    function UndoButtons() {
      const notify = useNotify();
      const undoable = (run: () => void) =>
        notify({
          message: "Moved 1 file to Archive.",
          variant: "success",
          action: { label: "Undo", run },
        });
      return (
        <>
          <button type="button" onClick={() => undoable(first)}>
            First
          </button>
          <button type="button" onClick={() => undoable(second)}>
            Second
          </button>
        </>
      );
    }
    renderWithQueryClient(
      <NotificationsProvider>
        <UndoButtons />
      </NotificationsProvider>,
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "First" }));
    });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Second" }));
    });

    const undos = screen.getAllByRole("button", { name: "Undo" });
    expect(undos).toHaveLength(2);
    act(() => {
      fireEvent.click(undos[1]);
    });
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  });

  describe("the session undo stack", () => {
    type OnUndo = (name: string) => Promise<boolean>;

    function UndoableActions({ onUndo }: { onUndo: OnUndo }) {
      const notify = useNotify();
      const undoLast = useUndoLast();
      const offer = (name: string) =>
        notify({ message: `Deleted ${name}.`, variant: "success", undo: () => onUndo(name) });
      return (
        <>
          <button type="button" onClick={() => offer("a.png")}>
            Delete a
          </button>
          <button type="button" onClick={() => offer("b.png")}>
            Delete b
          </button>
          <button type="button" onClick={() => undoLast()}>
            Undo last
          </button>
        </>
      );
    }

    function renderUndoable(onUndo: OnUndo, extra?: React.ReactNode) {
      return renderWithQueryClient(
        <NotificationsProvider>
          <UndoableActions onUndo={onUndo} />
          {extra}
        </NotificationsProvider>,
      );
    }

    const exiting = (text: string) =>
      screen
        .getByText(text)
        .closest(".notifications__toast")
        ?.classList.contains("notifications__toast--exiting");

    it("undoes the newest operation first, each once, and says what it undid", async () => {
      const onUndo = vi.fn<OnUndo>().mockResolvedValue(true);
      renderUndoable(onUndo);

      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "Delete a" }));
        fireEvent.click(screen.getByRole("button", { name: "Delete b" }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Undo last" }));
      });
      expect(onUndo).toHaveBeenLastCalledWith("b.png");
      expect(screen.getByText("Undone: Deleted b.png.")).toBeInTheDocument();
      // Its toast closes, so no Undo is left on screen for what already ran.
      expect(exiting("Deleted b.png.")).toBe(true);
      expect(exiting("Deleted a.png.")).toBe(false);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Undo last" }));
      });
      expect(onUndo.mock.calls).toEqual([["b.png"], ["a.png"]]);
    });

    it("does not report undone what failed and said so", async () => {
      renderUndoable(vi.fn<OnUndo>().mockResolvedValue(false));

      act(() => {
        fireEvent.click(screen.getByRole("button", { name: "Delete a" }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Undo last" }));
      });

      expect(screen.queryByText("Undone: Deleted a.png.")).toBeNull();
    });

    function HistoryRow({ row }: { row: NotificationRecord }) {
      const action = useNotificationHistory().actionFor(row);
      return action ? (
        <button type="button" onClick={action.run}>
          Row undo
        </button>
      ) : null;
    }

    it("leaves Undo on the history row until it has run", async () => {
      const onUndo = vi.fn<OnUndo>().mockResolvedValue(true);
      postNotification.mockResolvedValue(
        record({ id: "client-1", message: "Deleted a.png.", source: "client", job_id: null }),
      );
      const row = record({ id: "client-1", source: "client", job_id: null });
      renderUndoable(onUndo, <HistoryRow row={row} />);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Delete a" }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Row undo" }));
      });

      expect(onUndo).toHaveBeenCalledWith("a.png");
      expect(screen.queryByRole("button", { name: "Row undo" })).toBeNull();
    });

    it("takes Undo off a history row once its operation falls off the stack", async () => {
      const onUndo = vi.fn<OnUndo>().mockResolvedValue(true);
      postNotification
        .mockResolvedValueOnce(record({ id: "client-1", source: "client", job_id: null }))
        .mockResolvedValue(record({ id: "client-later", source: "client", job_id: null }));
      const row = record({ id: "client-1", source: "client", job_id: null });
      renderUndoable(onUndo, <HistoryRow row={row} />);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Delete a" }));
      });
      expect(screen.getByRole("button", { name: "Row undo" })).toBeInTheDocument();
      // The stack keeps 20 operations; the 21st pushes the first off.
      for (let count = 0; count < 20; count += 1) {
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "Delete b" }));
        });
      }

      expect(screen.queryByRole("button", { name: "Row undo" })).toBeNull();
    });
  });

  it("caps the visible stack so a burst cannot cover the screen", () => {
    const messages = ["First.", "Second.", "Third.", "Fourth."];

    renderWithQueryClient(
      <NotificationsProvider>
        {messages.map((message) => (
          <NotifyButton key={message} message={message} />
        ))}
      </NotificationsProvider>,
    );

    const liveToasts = () =>
      screen
        .queryAllByRole("alert")
        .filter((toast) => !toast.classList.contains("notifications__toast--exiting"));

    for (const message of messages.slice(0, MAX_VISIBLE_TOASTS)) {
      act(() => {
        fireEvent.click(screen.getByRole("button", { name: `Notify ${message}` }));
      });
    }
    expect(liveToasts()).toHaveLength(MAX_VISIBLE_TOASTS);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Notify Fourth." }));
    });

    const live = liveToasts();
    expect(live).toHaveLength(MAX_VISIBLE_TOASTS);
    expect(live.some((toast) => toast.textContent?.includes("First."))).toBe(false);
    expect(live.at(-1)).toHaveTextContent("Fourth.");
  });

  it("keeps an error on screen while newer toasts take the room of older ones", () => {
    renderWithQueryClient(
      <NotificationsProvider>
        <NotifyButton message="Could not save." />
        {["One.", "Two.", "Three."].map((message) => (
          <NotifyButton key={message} message={message} variant="success" />
        ))}
      </NotificationsProvider>,
    );
    const press = (message: string) =>
      act(() => {
        fireEvent.click(screen.getByRole("button", { name: `Notify ${message}` }));
      });

    for (const message of ["Could not save.", "One.", "Two.", "Three."]) press(message);

    const live = screen
      .queryAllByRole("alert")
      .filter((toast) => !toast.classList.contains("notifications__toast--exiting"))
      .map((toast) => toast.textContent);
    expect(live.some((text) => text?.includes("Could not save."))).toBe(true);
    expect(live.some((text) => text?.includes("One."))).toBe(false);
  });

  it("keeps the toast on screen when recording it in the feed fails", () => {
    postNotification.mockRejectedValue(new Error("Backend unreachable"));

    renderWithQueryClient(
      <NotificationsProvider>
        <NotifyButton message="Could not reach the server." />
      </NotificationsProvider>,
    );

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Could not reach the server.");
  });

  it("raises a toast for a pushed job outcome", () => {
    renderProvider(null);

    act(() => {
      emit({ type: "notification", notification: record() });
    });

    expect(screen.getByRole("status")).toHaveTextContent('Auto-caption completed in "Photos".');
  });

  it("offers the follow-up a contributor has for a pushed outcome", () => {
    const open = vi.fn<() => void>();
    const actionFor: NotificationActionFor = (entry) =>
      entry.job_id === "export-1" ? { label: "Open", run: open } : undefined;
    function Actions() {
      useNotificationActions("exports", actionFor);
      return null;
    }
    renderProvider(<Actions />);

    act(() => {
      emit({
        type: "notification",
        notification: record({ job_id: "export-1", message: "Exported trip.mp4" }),
      });
    });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Open" }));
    });

    expect(open).toHaveBeenCalledTimes(1);
    act(() => {
      emit({ type: "notification", notification: record({ id: "other" }) });
    });
    const plain = screen
      .getAllByRole("status")
      .find((toast) => toast.textContent?.includes("Auto-caption completed"));
    expect(plain).toBeDefined();
    expect(within(plain!).queryByRole("button", { name: "Open" })).not.toBeInTheDocument();
  });

  it("prefers higher-priority action providers regardless of effect mount order", () => {
    const undo = vi.fn<() => void>();
    const show = vi.fn<() => void>();
    const fallbackAction: NotificationActionFor = () => ({ label: "Show job", run: show });
    const undoAction: NotificationActionFor = (entry) =>
      entry.job_id === "job-1" ? { label: "Undo", run: undo } : undefined;
    function ChildFallback() {
      useNotificationActions("job-outcome", fallbackAction, -10);
      return null;
    }
    function ParentUndo() {
      // Child effect mounts before parent effect; priority must still pick Undo first.
      useNotificationActions("caption-job-undo", undoAction, 10);
      return <ChildFallback />;
    }
    renderProvider(<ParentUndo />);

    act(() => {
      emit({ type: "notification", notification: record({ job_id: "job-1" }) });
    });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(show).not.toHaveBeenCalled();

    act(() => {
      emit({ type: "notification", notification: record({ id: "other", job_id: "job-2" }) });
    });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Show job" }));
    });
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("does not re-toast a client notification another tab raised", () => {
    renderProvider(null);

    act(() => {
      emit({
        type: "notification",
        notification: record({ source: "client", message: "Folder path copied." }),
      });
    });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("re-reads the feed when the stream connects", async () => {
    const stream = installFakeEventSource();
    renderWithQueryClient(
      <ServerEventsProvider>
        <NotificationsProvider>{null}</NotificationsProvider>
      </ServerEventsProvider>,
    );
    expect(fetchNotifications).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    act(() => stream.open());

    expect(fetchNotifications).toHaveBeenCalledTimes(2);
  });

  it("does not re-read the feed when the stream merely drops", async () => {
    const stream = installFakeEventSource();
    renderWithQueryClient(
      <ServerEventsProvider>
        <NotificationsProvider>{null}</NotificationsProvider>
      </ServerEventsProvider>,
    );
    act(() => stream.open());
    const calls = fetchNotifications.mock.calls.length;

    act(() => stream.source().onerror?.());

    expect(fetchNotifications).toHaveBeenCalledTimes(calls);
  });

  it("re-reads the feed when the tab is looked at again", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    renderWithStream(true);
    expect(fetchNotifications).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () => {
      // Bubbles, as the browser's does: the query client listens on window.
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    });

    expect(fetchNotifications).toHaveBeenCalledTimes(2);
  });
});

describe("desktop notifications", () => {
  const shown: { title: string; options?: NotificationOptions }[] = [];

  class FakeNotification {
    static permission: NotificationPermission = "granted";
    onclick: (() => void) | null = null;
    constructor(title: string, options?: NotificationOptions) {
      shown.push({ title, options });
    }
    close() {}
  }

  const NOTIFIER: DesktopNotifier = { enabled: true, notifier: true, level: "all" };
  const OTHER_TAB: DesktopNotifier = { enabled: true, notifier: false, level: "all" };
  let focused: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    shown.length = 0;
    vi.stubGlobal("Notification", FakeNotification);
    focused = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    fetchNotifications.mockResolvedValue([]);
    postNotification.mockResolvedValue(record({ source: "client" }));
  });

  afterEach(() => {
    focused.mockRestore();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const emitJobOutcome = (overrides: Partial<NotificationRecord> = {}) =>
    act(() => emit({ type: "notification", notification: record(overrides) }));

  it("mirrors a job outcome to the desktop while no tab is focused", () => {
    renderProvider(null, NOTIFIER);

    emitJobOutcome({ count: 2 });

    expect(shown).toEqual([
      {
        title: "DataForge",
        options: { body: 'Auto-caption completed in "Photos".', tag: "notification-1:2" },
      },
    ]);
  });

  it("leaves job outcomes to the toast while DataForge is focused", () => {
    focused.mockReturnValue(true);
    renderProvider(null, NOTIFIER);

    emitJobOutcome();

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(shown).toEqual([]);
  });

  it("leaves job outcomes to the notifier tab", () => {
    renderProvider(null, OTHER_TAB);

    emitJobOutcome();

    expect(shown).toEqual([]);
  });

  it("does not mirror another tab's toasts", () => {
    renderProvider(null, NOTIFIER);

    emitJobOutcome({ source: "client" });

    expect(shown).toEqual([]);
  });

  it("mirrors this tab's own toast while it is not focused, notifier or not", () => {
    renderProvider(<NotifyButton message="Move failed" />, OTHER_TAB);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });

    expect(shown).toHaveLength(1);
    expect(shown[0].options?.body).toBe("Move failed");
  });

  it("sends only errors to the desktop when narrowed to errors", () => {
    renderProvider(<NotifyButton message="Move failed" variant="warning" />, {
      ...NOTIFIER,
      level: "errors",
    });

    emitJobOutcome({ id: "done", variant: "success" });
    emitJobOutcome({ id: "partly", variant: "warning" });
    emitJobOutcome({ id: "failed", variant: "danger" });
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });

    expect(shown.map(({ options }) => options?.tag)).toEqual(["failed:1"]);
  });

  it("sends warnings and errors, not successes, when narrowed to warnings", () => {
    renderProvider(null, { ...NOTIFIER, level: "warnings" });

    emitJobOutcome({ id: "done", variant: "success" });
    emitJobOutcome({ id: "partly", variant: "warning" });
    emitJobOutcome({ id: "failed", variant: "danger" });

    expect(shown.map(({ options }) => options?.tag)).toEqual(["partly:1", "failed:1"]);
  });

  it("shows nothing on the desktop while turned off", () => {
    renderProvider(<NotifyButton message="Move failed" />);

    emitJobOutcome();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^Notify / }));
    });

    expect(shown).toEqual([]);
  });

  it("does not re-render action-only consumers when notifications arrive", () => {
    const onRender = vi.fn<() => void>();
    const ActionOnly = memo(function ActionOnly({ recordRender }: { recordRender: () => void }) {
      recordRender();
      useNotify();
      useUndoLast();
      return null;
    });

    renderProvider(<ActionOnly recordRender={onRender} />);
    const initialRenders = onRender.mock.calls.length;

    act(() => {
      emit({ type: "notification", notification: record({ id: "n-1" }) });
      emit({ type: "notification", notification: record({ id: "n-2" }) });
    });

    expect(onRender).toHaveBeenCalledTimes(initialRenders);
  });
});
