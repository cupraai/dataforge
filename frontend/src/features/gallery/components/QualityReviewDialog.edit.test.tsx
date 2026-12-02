import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type * as imageEditApi from "@/features/gallery/api/imageEdit";
import { applyImageEdit, fetchImageEditState } from "@/features/gallery/api/imageEdit";
import * as qualityApi from "@/features/gallery/api/quality";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { stubImageElement } from "@/test/imageElement";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { GalleryItem, MediaDeleteResponse, QualityFinding } from "@/shared/types";
import { QualityReviewDialog } from "./QualityReviewDialog";

vi.mock("@/shared/lib/defer", () => ({
  deferNonCriticalWork: (callback: () => void) => {
    callback();
    return () => {};
  },
}));

vi.mock("@/features/gallery/api/imageEdit", async (importOriginal) => {
  const actual = await importOriginal<typeof imageEditApi>();
  return {
    ...actual,
    fetchImageEditState: vi.fn<typeof fetchImageEditState>(),
    applyImageEdit: vi.fn<typeof applyImageEdit>(),
  };
});

const DARK: QualityFinding = { check: "dark", severity: "warning", message: "Very dark." };
const SMALL: QualityFinding = {
  check: "low_resolution",
  severity: "error",
  message: "Below the training size.",
};

function flagged(name: string): GalleryItem {
  return mediaItem(name, HOME_PATH, { quality_findings: [DARK] });
}

function renderDialog(items: GalleryItem[]) {
  const onIndexChange = vi.fn<(index: number) => void>();
  const onEdited = vi.fn<() => void>();
  renderWithProviders(
    <QualityReviewDialog
      items={items}
      index={0}
      onClose={vi.fn<() => void>()}
      onIndexChange={onIndexChange}
      onDeleted={vi.fn<(path: string, result: MediaDeleteResponse) => void>()}
      onEdited={onEdited}
    />,
  );
  return { onIndexChange, onEdited };
}

async function rotateRight(user: ReturnType<typeof userEvent.setup>, name: string) {
  const dialog = screen.getByRole("dialog", { name: `Review quality of ${name}` });
  await user.click(within(dialog).getByRole("button", { name: `Edit ${name}` }));
  // jsdom never fires `load`, and the panel stays locked until a size is known.
  fireEvent.load(dialog.querySelector("img")!);
  await user.click(within(dialog).getByRole("tab", { name: /^Rotate$/ }));
  await user.click(within(dialog).getByRole("button", { name: "Rotate right" }));
  return dialog;
}

describe("QualityReviewDialog editing", () => {
  let restoreImage: (() => void) | undefined;

  beforeEach(() => {
    installMockBackend();
    restoreImage = stubImageElement({ width: 1920, height: 1080 });
    vi.mocked(fetchImageEditState)
      .mockReset()
      .mockImplementation(async (path) => ({
        path,
        has_backup: false,
        spec: null,
      }));
    vi.mocked(applyImageEdit)
      .mockReset()
      .mockImplementation(async (path) => ({
        path,
        size: 2048,
        modified_at: "2026-03-15T15:00:00.000Z",
        width: 1080,
        height: 1920,
        has_backup: true,
        replaced_externally: false,
      }));
  });

  afterEach(() => {
    // `vi.restoreAllMocks()` does not undo `defineProperty`.
    restoreImage?.();
    restoreImage = undefined;
  });

  it("checks an edited file again and says when it passes", async () => {
    const user = userEvent.setup();
    const item = flagged("night.png");
    const check = vi
      .spyOn(qualityApi, "checkMediaQuality")
      .mockResolvedValue({ item: { ...item, quality_findings: [], has_backup: true } });
    const { onEdited } = renderDialog([item]);

    const dialog = await rotateRight(user, "night.png");
    await user.click(within(dialog).getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(check).toHaveBeenCalledWith(item.path));
    expect(await within(dialog).findByText("Fixed")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Keep" })).toBeDisabled();
    expect(onEdited).toHaveBeenCalledTimes(1);
  });

  it("lists what an edit left behind", async () => {
    const user = userEvent.setup();
    const item = flagged("night.png");
    vi.spyOn(qualityApi, "checkMediaQuality").mockResolvedValue({
      item: { ...item, quality_findings: [SMALL] },
    });
    renderDialog([item]);

    const dialog = await rotateRight(user, "night.png");
    await user.click(within(dialog).getByRole("button", { name: "Apply" }));

    expect(await within(dialog).findByText(SMALL.message)).toBeInTheDocument();
    expect(within(dialog).queryByText(DARK.message)).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Keep" })).toBeEnabled();
  });

  it("asks before moving on from unapplied edits", async () => {
    const user = userEvent.setup();
    const { onIndexChange } = renderDialog([flagged("one.png"), flagged("two.png")]);

    const dialog = await rotateRight(user, "one.png");
    await user.click(within(dialog).getByRole("button", { name: "Skip" }));
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(onIndexChange).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Skip" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(onIndexChange).toHaveBeenCalledWith(1);
  });
});
