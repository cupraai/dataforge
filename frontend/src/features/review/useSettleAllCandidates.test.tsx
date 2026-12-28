import { act, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { acceptCandidates, rejectCandidates } from "@/entities/comfy/comfyCandidates";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import { AppProviders } from "@/test/AppProviders";
import { installMockBackend } from "@/test/mockBackend";
import type { ComfyCandidateBatchResponse } from "@/shared/types";
import {
  useSettleAllCandidates,
  type UseSettleAllCandidatesOptions,
} from "./useSettleAllCandidates";

vi.mock("@/entities/comfy/comfyCandidates", () => ({
  acceptCandidates: vi.fn<typeof acceptCandidates>(),
  rejectCandidates: vi.fn<typeof rejectCandidates>(),
}));

const acceptCandidatesMock = vi.mocked(acceptCandidates);
const rejectCandidatesMock = vi.mocked(rejectCandidates);

const LAKE = "C:\\Photos\\lake.png";
const RIDGE = "C:\\Photos\\ridge.png";
const FIELD = "C:\\Photos\\field.png";

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      {children}
      <OverlayHost />
    </AppProviders>
  );
}

function batchResult(
  overrides: Partial<ComfyCandidateBatchResponse> = {},
): ComfyCandidateBatchResponse {
  return { settled: [LAKE, RIDGE], skipped: [], failed: [], ...overrides };
}

type Props = Omit<UseSettleAllCandidatesOptions, "onSettled" | "folderLabel">;

function renderSettleAll(
  props: Partial<Props> = {},
  onSettled = vi.fn<() => void | Promise<void>>(),
) {
  const initialProps: Props = {
    folderItemCount: 5,
    candidatePaths: [LAKE, RIDGE],
    selectedPaths: null,
    ...props,
  };
  return renderHook(
    (current: Props) => useSettleAllCandidates({ ...current, folderLabel: "Photos", onSettled }),
    { wrapper: Wrapper, initialProps },
  );
}

beforeEach(() => {
  installMockBackend();
});

describe("useSettleAllCandidates", () => {
  afterEach(() => {
    acceptCandidatesMock.mockReset();
    rejectCandidatesMock.mockReset();
  });

  describe("with nothing selected", () => {
    it("scopes the whole folder and says how many of its files are staged", () => {
      const { result } = renderSettleAll();

      act(() => result.current.openConfirm("accept"));

      expect(
        screen.getByRole("alertdialog", { name: "Accept all staged candidates?" }),
      ).toBeInTheDocument();
      expect(screen.getByText(/2 of them have a staged candidate\./)).toBeInTheDocument();
    });

    it("accepts every candidate in the folder", async () => {
      const user = userEvent.setup();
      acceptCandidatesMock.mockResolvedValue(batchResult());
      const { result } = renderSettleAll();

      act(() => result.current.openConfirm("accept"));
      await user.click(screen.getByRole("button", { name: "Accept" }));

      expect(acceptCandidatesMock).toHaveBeenCalledWith([LAKE, RIDGE], true);
    });

    it("accepts without the original metadata once that is turned off", async () => {
      const user = userEvent.setup();
      acceptCandidatesMock.mockResolvedValue(batchResult());
      const { result } = renderSettleAll();

      act(() => result.current.openConfirm("accept"));
      await user.click(screen.getByRole("checkbox", { name: "Keep original metadata" }));
      await user.click(screen.getByRole("button", { name: "Accept" }));

      expect(acceptCandidatesMock).toHaveBeenCalledWith([LAKE, RIDGE], false);
    });
  });

  describe("with files selected", () => {
    it("accepts only the selected files' candidates", async () => {
      const user = userEvent.setup();
      acceptCandidatesMock.mockResolvedValue(batchResult({ settled: [RIDGE] }));
      const { result } = renderSettleAll({ selectedPaths: new Set([RIDGE, FIELD]) });

      expect(result.current.count).toBe(1);
      expect(result.current.fromSelection).toBe(true);

      act(() => result.current.openConfirm("accept"));
      await user.click(screen.getByRole("button", { name: "Accept" }));

      expect(acceptCandidatesMock).toHaveBeenCalledWith([RIDGE], true);
    });

    it("scopes the selection, not the folder", () => {
      const { result } = renderSettleAll({ selectedPaths: new Set([RIDGE, FIELD]) });

      act(() => result.current.openConfirm("accept"));

      expect(
        screen.getByRole("alertdialog", { name: "Accept selected candidates?" }),
      ).toBeInTheDocument();
      expect(screen.getByText(/1 of them has a staged candidate\./)).toBeInTheDocument();
    });

    it("drops the note when every selected file has a candidate", () => {
      const { result } = renderSettleAll({ selectedPaths: new Set([LAKE, RIDGE]) });

      act(() => result.current.openConfirm("accept"));

      expect(screen.queryByText(/have a staged candidate/)).not.toBeInTheDocument();
    });

    it("does not open when no selected file has a candidate", () => {
      const { result } = renderSettleAll({ selectedPaths: new Set([FIELD]) });

      act(() => result.current.openConfirm("accept"));

      expect(result.current.count).toBe(0);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  it("does not open when nothing is waiting", () => {
    const { result } = renderSettleAll({ candidatePaths: [] });

    act(() => result.current.openConfirm("accept"));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("closes on cancel without accepting anything", async () => {
    const user = userEvent.setup();
    const { result } = renderSettleAll();

    act(() => result.current.openConfirm("accept"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(acceptCandidatesMock).not.toHaveBeenCalled();
  });

  it("accepts what the dialog showed, not what changed while it was open", async () => {
    const user = userEvent.setup();
    acceptCandidatesMock.mockResolvedValue(batchResult({ settled: [LAKE] }));
    const { result, rerender } = renderSettleAll({ candidatePaths: [LAKE] });

    act(() => result.current.openConfirm("accept"));
    rerender({ folderItemCount: 5, candidatePaths: [LAKE, RIDGE], selectedPaths: null });

    expect(screen.getByText(/1 of them has a staged candidate\./)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Accept" }));

    expect(acceptCandidatesMock).toHaveBeenCalledWith([LAKE], true);
  });

  it("ignores cancel while the batch is in flight", async () => {
    const user = userEvent.setup();
    let finish!: (value: ComfyCandidateBatchResponse) => void;
    acceptCandidatesMock.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { result } = renderSettleAll();

    act(() => result.current.openConfirm("accept"));
    await user.click(screen.getByRole("button", { name: "Accept" }));

    expect(screen.getByRole("button", { name: "Accepting..." })).toBeDisabled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await act(async () => {
      finish(batchResult());
    });

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("refreshes before notifying, so the toast and the grid agree", async () => {
    const user = userEvent.setup();
    const order: string[] = [];
    acceptCandidatesMock.mockImplementation(async () => {
      order.push("api");
      return batchResult();
    });
    const onSettled = vi.fn<() => Promise<void>>(async () => {
      order.push("refreshed");
    });
    const { result } = renderSettleAll({}, onSettled);

    act(() => result.current.openConfirm("accept"));
    await user.click(screen.getByRole("button", { name: "Accept" }));

    expect(order).toEqual(["api", "refreshed"]);
    expect(screen.getByRole("status")).toHaveTextContent("Accepted 2 candidates.");
  });

  it("closes and notifies danger when the request fails", async () => {
    const user = userEvent.setup();
    acceptCandidatesMock.mockRejectedValue(new Error("Permission denied"));
    const onSettled = vi.fn<() => void | Promise<void>>();
    const { result } = renderSettleAll({}, onSettled);

    act(() => result.current.openConfirm("accept"));
    await user.click(screen.getByRole("button", { name: "Accept" }));

    expect(onSettled).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Permission denied");
  });

  describe("deleting", () => {
    it("deletes the scoped candidates and never accepts them", async () => {
      const user = userEvent.setup();
      rejectCandidatesMock.mockResolvedValue(batchResult({ settled: [RIDGE] }));
      const { result } = renderSettleAll({ selectedPaths: new Set([RIDGE, FIELD]) });

      act(() => result.current.openConfirm("delete"));
      await user.click(screen.getByRole("button", { name: "Delete" }));

      expect(rejectCandidatesMock).toHaveBeenCalledWith([RIDGE]);
      expect(acceptCandidatesMock).not.toHaveBeenCalled();
    });

    it("opens the delete confirmation with the same scope as accepting", () => {
      const { result } = renderSettleAll();

      act(() => result.current.openConfirm("delete"));

      expect(
        screen.getByRole("alertdialog", { name: "Delete all staged candidates?" }),
      ).toBeInTheDocument();
      expect(screen.getByText(/2 of them have a staged candidate\./)).toBeInTheDocument();
    });

    it("refreshes, then reports what it deleted", async () => {
      const user = userEvent.setup();
      rejectCandidatesMock.mockResolvedValue(batchResult());
      const onSettled = vi.fn<() => void | Promise<void>>();
      const { result } = renderSettleAll({}, onSettled);

      act(() => result.current.openConfirm("delete"));
      await user.click(screen.getByRole("button", { name: "Delete" }));

      expect(onSettled).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent("Deleted 2 candidates.");
    });
  });
});
