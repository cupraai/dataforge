import { act, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { deleteSidecars } from "@/features/review/sidecars";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import { AppProviders } from "@/test/AppProviders";
import { installMockBackend } from "@/test/mockBackend";
import type { SidecarDeleteResponse } from "@/shared/types";
import { useSidecarSweep } from "./useSidecarSweep";

vi.mock("@/features/review/sidecars", () => ({
  deleteSidecars: vi.fn<typeof deleteSidecars>(),
}));

const deleteSidecarsMock = vi.mocked(deleteSidecars);

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      {children}
      <OverlayHost />
    </AppProviders>
  );
}

function sweepResult(overrides: Partial<SidecarDeleteResponse> = {}): SidecarDeleteResponse {
  return {
    folder: "C:\\Photos",
    kind: "issue",
    deleted: ["sunset.issue.json"],
    failed: [],
    deletes_to_trash: true,
    ...overrides,
  };
}

function renderSweep(onSwept = vi.fn<() => void | Promise<void>>()) {
  return renderHook(
    () =>
      useSidecarSweep({
        folderPath: "C:\\Photos",
        folderLabel: "Photos",
        issueCount: 2,
        duplicateCount: 1,
        qualityCount: 0,
        emptyCaptionCount: 3,
        onSwept,
      }),
    { wrapper: Wrapper },
  );
}

beforeEach(() => {
  installMockBackend();
});

describe("useSidecarSweep", () => {
  afterEach(() => {
    deleteSidecarsMock.mockReset();
  });

  it("opens a pending sweep of the requested kind", () => {
    const { result } = renderSweep();

    act(() => result.current.openSweep("issue"));

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText(/2 caption issue files/i)).toBeInTheDocument();
    expect(screen.getByText(/Photos/)).toBeInTheDocument();
  });

  it("opens the empty caption sweep with its own count", () => {
    const { result } = renderSweep();

    act(() => result.current.openSweep("empty_caption"));

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText(/3 empty caption files/i)).toBeInTheDocument();
  });

  it("does not open a sweep when the count is zero", () => {
    const { result } = renderHook(
      () =>
        useSidecarSweep({
          folderPath: "C:\\Photos",
          folderLabel: "Photos",
          issueCount: 0,
          duplicateCount: 0,
          qualityCount: 0,
          emptyCaptionCount: 0,
          onSwept: vi.fn<() => void | Promise<void>>(),
        }),
      { wrapper: Wrapper },
    );

    act(() => result.current.openSweep("issue"));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("does not open a sweep without a folder to sweep", () => {
    const { result } = renderHook(
      () =>
        useSidecarSweep({
          folderPath: undefined,
          folderLabel: "this folder",
          issueCount: 2,
          duplicateCount: 1,
          qualityCount: 0,
          emptyCaptionCount: 0,
          onSwept: vi.fn<() => void | Promise<void>>(),
        }),
      { wrapper: Wrapper },
    );

    act(() => result.current.openSweep("issue"));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("counts each kind separately", () => {
    const { result } = renderSweep();

    expect(result.current.counts).toEqual({ issue: 2, duplicate: 1, quality: 0, empty_caption: 3 });

    act(() => result.current.openSweep("duplicate"));
    expect(screen.getByText(/1 duplicate finding file/i)).toBeInTheDocument();
  });

  it("clears the pending sweep on cancel", async () => {
    const user = userEvent.setup();
    const { result } = renderSweep();

    act(() => result.current.openSweep("duplicate"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("ignores cancel while a sweep is in flight", async () => {
    const user = userEvent.setup();
    let finish!: (value: SidecarDeleteResponse) => void;
    deleteSidecarsMock.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );

    const { result } = renderSweep();

    act(() => result.current.openSweep("issue"));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(screen.getByRole("button", { name: "Deleting..." })).toBeDisabled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await act(async () => {
      finish(sweepResult());
    });

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("confirms with the pending kind, then refreshes, then notifies", async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    deleteSidecarsMock.mockImplementation(async () => {
      order.push("api");
      return sweepResult();
    });
    const onSwept = vi.fn<() => Promise<void>>(async () => {
      order.push("swept");
    });

    const { result } = renderSweep(onSwept);

    act(() => result.current.openSweep("issue"));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(deleteSidecarsMock).toHaveBeenCalledWith("C:\\Photos", "issue");
    expect(onSwept).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["api", "swept"]);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Moved 1 caption issue file to the Trash.",
    );
  });

  it("closes the dialog and notifies danger when the request fails", async () => {
    const user = userEvent.setup();
    deleteSidecarsMock.mockRejectedValue(new Error("Permission denied"));
    const onSwept = vi.fn<() => void | Promise<void>>();
    const { result } = renderSweep(onSwept);

    act(() => result.current.openSweep("duplicate"));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    expect(onSwept).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Permission denied");
  });
});
