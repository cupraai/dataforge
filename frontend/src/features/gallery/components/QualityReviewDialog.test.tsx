import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as imageEditApi from "@/features/gallery/api/imageEdit";
import * as mediaApi from "@/features/gallery/api/media";
import * as qualityApi from "@/features/gallery/api/quality";
import { HOME_PATH, mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders as render } from "@/test/renderWithProviders";
import type { GalleryItem, MediaDeleteResponse, QualityFinding } from "@/shared/types";
import { QualityReviewDialog } from "./QualityReviewDialog";

const SOFT: QualityFinding = {
  check: "soft",
  severity: "warning",
  message: "Lacks fine detail at the training size.",
};
const SKIPPED: QualityFinding = {
  check: "trainer_skips",
  severity: "error",
  message: "AI-Toolkit does not train .bmp files.",
};

function flagged(name: string, findings: QualityFinding[] = [SOFT]): GalleryItem {
  return mediaItem(name, HOME_PATH, { quality_findings: findings });
}

function renderDialog(items: GalleryItem[], index = 0) {
  const onClose = vi.fn<() => void>();
  const onIndexChange = vi.fn<(index: number) => void>();
  const onDeleted = vi.fn<(path: string, result: MediaDeleteResponse) => void>();
  const onEdited = vi.fn<() => void>();
  render(
    <QualityReviewDialog
      items={items}
      index={index}
      onClose={onClose}
      onIndexChange={onIndexChange}
      onDeleted={onDeleted}
      onEdited={onEdited}
    />,
  );
  return { onClose, onIndexChange, onDeleted, onEdited };
}

describe("QualityReviewDialog", () => {
  beforeEach(() => {
    installMockBackend();
  });

  it("lists the findings, errors before warnings", () => {
    renderDialog([flagged("scan.png", [SOFT, SKIPPED])]);

    const dialog = screen.getByRole("dialog", { name: "Review quality of scan.png" });
    const groups = within(dialog).getAllByRole("list");
    expect(groups.map((group) => group.previousSibling?.textContent)).toEqual([
      "Errors",
      "Warnings",
    ]);
    expect(within(groups[0]).getByRole("listitem")).toHaveTextContent(
      `Skipped by AI-Toolkit. ${SKIPPED.message}`,
    );
    expect(within(groups[1]).getByRole("listitem")).toHaveTextContent(
      `Soft or upscaled. ${SOFT.message}`,
    );
  });

  it("offers no Edit for an animated WebP, which an edit would flatten", () => {
    const animated: QualityFinding = {
      check: "animated",
      severity: "warning",
      message: "Has 4 frames; AI-Toolkit trains only the first.",
    };
    renderDialog([flagged("loop.webp", [animated]), flagged("photo.webp")]);

    const dialog = screen.getByRole("dialog", { name: "Review quality of loop.webp" });
    expect(
      within(dialog).queryByRole("button", { name: "Edit loop.webp" }),
    ).not.toBeInTheDocument();
  });

  it("offers Edit for a still WebP", () => {
    renderDialog([flagged("photo.webp")]);

    const dialog = screen.getByRole("dialog", { name: "Review quality of photo.webp" });
    expect(within(dialog).getByRole("button", { name: "Edit photo.webp" })).toBeInTheDocument();
  });

  it("keeps a file by clearing its findings, refreshes the gallery, then moves on", async () => {
    const user = userEvent.setup();
    const dismiss = vi
      .spyOn(qualityApi, "dismissQualityFindings")
      .mockResolvedValue({ cleared: ["a.png"], failed: [] });
    const { onIndexChange, onClose, onEdited } = renderDialog([flagged("a.png"), flagged("b.png")]);

    await user.click(screen.getByRole("button", { name: "Keep" }));

    expect(dismiss).toHaveBeenCalledWith([`${HOME_PATH}\\a.png`]);
    expect(onEdited).toHaveBeenCalledTimes(1);
    expect(onIndexChange).toHaveBeenCalledWith(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes after the last file and says why a keep failed", async () => {
    const user = userEvent.setup();
    const dismiss = vi
      .spyOn(qualityApi, "dismissQualityFindings")
      .mockResolvedValueOnce({ cleared: [], failed: ["a.png"] })
      .mockResolvedValueOnce({ cleared: ["a.png"], failed: [] });
    const { onClose } = renderDialog([flagged("a.png")]);

    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not clear the findings for a.png.");
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(dismiss).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("deletes a file only once confirmed", async () => {
    const user = userEvent.setup();
    const path = `${HOME_PATH}\\a.png`;
    const result: MediaDeleteResponse = { path, deleted: [path], retained: [], recycled: [path] };
    const remove = vi.spyOn(mediaApi, "deleteMedia").mockResolvedValue(result);
    const { onDeleted, onIndexChange } = renderDialog([flagged("a.png"), flagged("b.png")]);

    await user.click(screen.getByRole("button", { name: "Delete" }));
    const confirm = screen.getByRole("alertdialog", { name: "Delete file?" });
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));

    expect(remove).toHaveBeenCalledWith(path);
    expect(onDeleted).toHaveBeenCalledWith(path, result);
    expect(onIndexChange).toHaveBeenCalledWith(1);
  });

  it("steps through the queue with Back and Skip", async () => {
    const user = userEvent.setup();
    const { onIndexChange } = renderDialog(
      [flagged("a.png"), flagged("b.png"), flagged("c.png")],
      1,
    );

    await user.click(screen.getByRole("button", { name: "Skip" }));
    await user.click(screen.getByRole("button", { name: "Back" }));

    expect(onIndexChange.mock.calls).toEqual([[2], [0]]);
  });

  it("supports E to edit, Ctrl+Z/Ctrl+Shift+Z for draft history, and Ctrl+Enter to apply", async () => {
    const user = userEvent.setup();
    vi.spyOn(imageEditApi, "fetchImageEditState").mockResolvedValue({
      path: `${HOME_PATH}\\photo.png`,
      has_backup: false,
      spec: null,
    });
    const applyEdit = vi.spyOn(imageEditApi, "applyImageEdit").mockResolvedValue({
      path: `${HOME_PATH}\\photo.png`,
      size: 2048,
      modified_at: "2026-03-15T15:00:00.000Z",
      has_backup: true,
      replaced_externally: false,
      width: 600,
      height: 800,
    });
    renderDialog([flagged("photo.png")]);

    await user.keyboard("e");
    const img = await screen.findByAltText("photo.png");
    Object.defineProperty(img, "naturalWidth", { value: 800, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 600, configurable: true });
    fireEvent.load(img);

    await user.click(await screen.findByRole("tab", { name: "Rotate" }));
    const rotateButton = await screen.findByRole("button", { name: "Rotate right" });
    await waitFor(() => expect(rotateButton).toBeEnabled());
    await user.click(rotateButton);

    const applyButton = screen.getByRole("button", { name: "Apply" });
    expect(applyButton).toBeEnabled();

    await user.keyboard("{Control>}z{/Control}");
    expect(applyButton).toBeDisabled();

    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(applyButton).toBeEnabled();

    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => {
      expect(applyEdit).toHaveBeenCalledTimes(1);
    });
  });
});
