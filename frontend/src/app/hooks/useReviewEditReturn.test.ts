import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { mediaItem } from "@/test/fixtures";
import type { GalleryItem } from "@/shared/types";
import { useReviewEditReturn, type ReviewEditReturnOptions } from "./useReviewEditReturn";

const FOLDER = "C:\\Photos";
const flagged = (name: string) =>
  mediaItem(name, FOLDER, {
    review: { quality_findings: [{ check: "dark", severity: "warning", message: "Dark." }] },
  });
const FIRST = flagged("first.png");
const SECOND = flagged("second.png");

function setup(opens: "opened" | "missing" = "opened") {
  const spies = {
    selectTab: vi.fn<ReviewEditReturnOptions["selectTab"]>().mockResolvedValue(undefined),
    openGalleryItem: vi.fn<ReviewEditReturnOptions["openGalleryItem"]>().mockReturnValue(opens),
    closeGalleryItem: vi.fn<() => void>(),
    focusReviewOn: vi.fn<(path: string) => void>(),
    goBack: vi.fn<() => void>(),
  };
  const initial: ReviewEditReturnOptions = {
    ...spies,
    tab: "review",
    editing: false,
    items: [FIRST, SECOND],
  };
  const view = renderHook((props: ReviewEditReturnOptions) => useReviewEditReturn(props), {
    initialProps: initial,
  });
  const show = (change: Partial<ReviewEditReturnOptions>) =>
    view.rerender({ ...initial, ...change });
  const edit = async (item: GalleryItem, next?: GalleryItem) => {
    await act(async () => view.result.current(item, next));
    show({ tab: "files" });
  };
  return { ...spies, show, edit };
}

describe("useReviewEditReturn", () => {
  it("returns to the finding while it stands, and to the next one once it is fixed", async () => {
    const open = setup();
    await open.edit(FIRST, SECOND);
    expect(open.openGalleryItem).toHaveBeenCalledWith(FIRST.file.path, "edit");
    expect(open.goBack).not.toHaveBeenCalled();
    open.show({ tab: "files", editing: true });
    open.show({ tab: "files" });
    expect(open.focusReviewOn).toHaveBeenCalledExactlyOnceWith(FIRST.file.path);
    expect(open.closeGalleryItem).toHaveBeenCalledOnce();
    expect(open.goBack).toHaveBeenCalledOnce();

    const fixed = setup();
    await fixed.edit(FIRST, SECOND);
    fixed.show({ tab: "files", editing: true });
    fixed.show({
      tab: "files",
      items: [{ ...FIRST, review: { ...FIRST.review, quality_findings: [] } }, SECOND],
    });
    expect(fixed.focusReviewOn).toHaveBeenCalledExactlyOnceWith(SECOND.file.path);
  });

  it("does not step back again when browser Back already left the editor", async () => {
    const view = setup();
    await view.edit(FIRST, SECOND);
    view.show({ tab: "files", editing: true });
    view.show({ tab: "review", editing: true });
    view.show({ tab: "review" });

    expect(view.focusReviewOn).toHaveBeenCalledExactlyOnceWith(FIRST.file.path);
    expect(view.closeGalleryItem).toHaveBeenCalledOnce();
    expect(view.goBack).not.toHaveBeenCalled();
  });

  it("leaves a later edit in Files alone when the file could not be opened", async () => {
    const view = setup("missing");
    await view.edit(FIRST);
    view.show({ tab: "files", editing: true });
    view.show({ tab: "files" });

    expect(view.goBack).not.toHaveBeenCalled();
  });
});
