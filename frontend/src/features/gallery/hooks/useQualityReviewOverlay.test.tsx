import { act, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { AppProviders } from "@/test/AppProviders";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import type { MediaDeleteResponse, QualityFinding } from "@/shared/types";
import { useQualityReviewOverlay } from "./useQualityReviewOverlay";
import { installMockBackend } from "@/test/mockBackend";

const SOFT: QualityFinding = { check: "soft", severity: "warning", message: "Soft." };
const flagged = [
  mediaItem("car.png", HOME_PATH, { quality_findings: [SOFT] }),
  mediaItem("boat.png", HOME_PATH, { quality_findings: [SOFT] }),
];

function renderOverlay() {
  const onItemsRemoved = vi.fn<(paths: string[]) => void>();
  const onReturnToItem = vi.fn<(path: string) => void>();
  const { result } = renderHook(
    () =>
      useQualityReviewOverlay({
        onItemsRemoved,
        refresh: vi.fn<() => void>(),
        onReturnToItem,
      }),
    { wrapper: AppProviders },
  );
  return { result, onItemsRemoved, onReturnToItem };
}

function deleted(path: string): MediaDeleteResponse {
  return { path, deleted: [path], retained: [], recycled: [path] };
}

beforeEach(() => {
  installMockBackend();
});

describe("useQualityReviewOverlay", () => {
  it("queues only flagged files, from the top", () => {
    const { result } = renderOverlay();

    act(() => result.current.openQualityReview([mediaItem("clean.png", HOME_PATH), ...flagged]));

    expect(result.current.overlay.open).toBe(true);
    expect(result.current.overlay.items.map((item) => item.name)).toEqual(["car.png", "boat.png"]);
    expect(result.current.overlay.index).toBe(0);
  });

  it("says so rather than opening on nothing", async () => {
    const { result } = renderOverlay();

    act(() => result.current.openQualityReview([mediaItem("clean.png", HOME_PATH)]));

    expect(await screen.findByRole("status")).toHaveTextContent("No quality findings to review.");
    expect(result.current.overlay.open).toBe(false);
  });

  it("returns to the file it was opened for", () => {
    const { result, onReturnToItem } = renderOverlay();

    act(() => result.current.openQualityReview([flagged[0]], flagged[0].path));
    act(() => result.current.overlay.onClose());
    act(() => result.current.overlay.onClose());

    expect(onReturnToItem).toHaveBeenCalledTimes(1);
    expect(onReturnToItem).toHaveBeenCalledWith(flagged[0].path);
  });

  it("drops a deleted file from the gallery, offers Undo, and does not return to it", async () => {
    const { result, onItemsRemoved, onReturnToItem } = renderOverlay();

    act(() => result.current.openQualityReview([flagged[0]], flagged[0].path));
    // The dialog deletes its last file and closes in one go.
    act(() => {
      result.current.overlay.onDeleted(flagged[0].path, deleted(flagged[0].path));
      result.current.overlay.onClose();
    });

    expect(onItemsRemoved).toHaveBeenCalledWith([flagged[0].path]);
    expect(onReturnToItem).not.toHaveBeenCalled();
    expect(await screen.findByRole("status")).toHaveTextContent("Deleted car.png.");
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });
});
