import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { useQuery } from "@tanstack/react-query";
import { BACKEND_UNREACHABLE, NetworkError } from "@/shared/api/http";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { getTopModalDialog } from "@/shared/lib/modalDialogs";
import { DialogShell } from "@/shared/ui/DialogShell";
import { installFakeEventSource } from "@/test/fakeEventSource";
import { queryWrapper } from "@/test/queryClient";
import { BackendUnavailable, HEALTH_TIMEOUT_MS } from "./BackendUnavailable";

function answering() {
  return vi.fn<() => Promise<Response>>(async () => Response.json({ status: "ok" }));
}

function unreachable() {
  return vi.fn<() => Promise<never>>(async () => {
    throw new TypeError("Failed to fetch");
  });
}

/** A server whose port still accepts connections but whose process no longer answers. */
function hanging() {
  return vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
  );
}

function FolderProbe({ read }: { read: () => Promise<string> }) {
  const { data } = useQuery({ queryKey: ["probe"], queryFn: read, retry: false });
  return data ? <p>{data}</p> : null;
}

function renderGate(read?: () => Promise<string>) {
  const { client, wrapper } = queryWrapper();
  render(
    <ServerEventsProvider>
      {read && <FolderProbe read={read} />}
      <BackendUnavailable />
    </ServerEventsProvider>,
    { wrapper },
  );
  return client;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("BackendUnavailable", () => {
  it("covers the app with the error while the API does not answer", async () => {
    installFakeEventSource();
    vi.stubGlobal("fetch", unreachable());

    renderGate();

    expect(await screen.findByRole("alert")).toHaveTextContent(BACKEND_UNREACHABLE.title);
    expect(screen.getByRole("alertdialog", { name: BACKEND_UNREACHABLE.title })).toHaveAttribute(
      "open",
    );
  });

  it("stays above an open dialog, and Escape neither lifts it nor closes the dialog", async () => {
    installFakeEventSource();
    vi.stubGlobal("fetch", unreachable());
    const user = userEvent.setup();
    const closeSettings = vi.fn<() => void>();
    const { wrapper } = queryWrapper();
    render(
      <ServerEventsProvider>
        <DialogShell block="settings-dialog" label="Settings" onClose={closeSettings}>
          <button type="button">Theme</button>
        </DialogShell>
        <BackendUnavailable />
      </ServerEventsProvider>,
      { wrapper },
    );

    const cover = await screen.findByRole("alertdialog", { name: BACKEND_UNREACHABLE.title });
    expect(getTopModalDialog()).toBe(cover);
    await user.keyboard("{Escape}");

    expect(cover).toHaveAttribute("open");
    expect(screen.getByRole("alert")).toHaveTextContent(BACKEND_UNREACHABLE.title);
    expect(closeSettings).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Settings" })).toHaveAttribute("open");
  });

  it("covers the app when the API accepts requests but never answers them", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    installFakeEventSource();
    vi.stubGlobal("fetch", hanging());

    renderGate();
    // The first probe and both retries each wait out the timeout.
    await act(() => vi.advanceTimersByTimeAsync(4 * HEALTH_TIMEOUT_MS));

    expect(await screen.findByRole("alert")).toHaveTextContent(BACKEND_UNREACHABLE.title);
  });

  it("keeps the error up while re-probing an API that never answered", async () => {
    installFakeEventSource();
    vi.stubGlobal("fetch", unreachable());
    const read = vi.fn<() => Promise<string>>().mockRejectedValue(new NetworkError());
    const client = renderGate(read);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(client.getQueryState(["probe"])?.status).toBe("error"));

    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    act(() => void client.refetchQueries({ queryKey: ["health"] }));

    await waitFor(() => expect(client.getQueryState(["health"])?.fetchStatus).toBe("fetching"));
    expect(screen.getByRole("alert")).toHaveTextContent(BACKEND_UNREACHABLE.title);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("stays out of the way while the API answers, even with an error", async () => {
    installFakeEventSource();
    const fetchMock = vi.fn<() => Promise<Response>>(
      async () => new Response("Not found", { status: 404 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderGate();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("re-probes when the event stream drops and lifts when it reconnects", async () => {
    const stream = installFakeEventSource();
    vi.stubGlobal("fetch", answering());
    const client = renderGate();
    act(() => stream.open());
    await waitFor(() => expect(client.getQueryState(["health"])?.status).toBe("success"));

    vi.stubGlobal("fetch", unreachable());
    act(() => stream.source().onerror?.());
    expect(await screen.findByRole("alert")).toHaveTextContent(BACKEND_UNREACHABLE.title);

    vi.stubGlobal("fetch", answering());
    act(() => stream.open());
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("re-reads whatever failed to reach the API once it answers again", async () => {
    const stream = installFakeEventSource();
    vi.stubGlobal("fetch", unreachable());
    const read = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new NetworkError())
      .mockResolvedValue("Folder contents");
    renderGate(read);
    expect(await screen.findByRole("alert")).toHaveTextContent(BACKEND_UNREACHABLE.title);

    vi.stubGlobal("fetch", answering());
    act(() => stream.open());

    expect(await screen.findByText("Folder contents")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
