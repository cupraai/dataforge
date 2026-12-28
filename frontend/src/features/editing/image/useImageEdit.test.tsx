import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  applyImageEdit,
  fetchImageAutoAdjust,
  fetchImageEditState,
  revertImageEdit,
} from "@/features/editing/image/api/imageEdit";
import * as qualityApi from "@/entities/asset/api/quality";
import { useImageEdit, type UseImageEditOptions } from "./useImageEdit";
import { AppProviders } from "@/test/AppProviders";
import { makeItem } from "@/test/galleryItemDialog";
import { HOME_PATH } from "@/test/fixtures";
import type { GalleryItem, ImageEditResponse, ImageEditSpec } from "@/shared/types";
import { RESTING_ADJUST } from "@/entities/edit/colorAdjust";
import { makeImageFill } from "@/test/fillControls";
import { installMockBackend } from "@/test/mockBackend";

vi.mock("@/features/editing/image/api/imageEdit", () => ({
  imageOriginalUrl: (path: string) => `/api/media?path=${path}&original=1`,
  fetchImageEditState: vi.fn<typeof fetchImageEditState>(),
  fetchImageAutoAdjust: vi.fn<typeof fetchImageAutoAdjust>(),
  applyImageEdit: vi.fn<typeof applyImageEdit>(),
  revertImageEdit: vi.fn<typeof revertImageEdit>(),
}));

vi.mock("@/entities/asset/api/quality", async (importOriginal) => ({
  ...(await importOriginal<typeof qualityApi>()),
  checkMediaQuality: vi.fn<typeof qualityApi.checkMediaQuality>(),
}));

const fetchStateMock = vi.mocked(fetchImageEditState);
const applyMock = vi.mocked(applyImageEdit);
const revertMock = vi.mocked(revertImageEdit);
const autoMock = vi.mocked(fetchImageAutoAdjust);

const SUGGESTION = { ...RESTING_ADJUST, exposure: 0.2, warmth: 0.1 };

const PHOTO = `${HOME_PATH}\\sunset.png`;

const EDITED: ImageEditResponse = {
  path: PHOTO,
  size: 2048,
  modified_at: "2026-03-15T15:00:00.000Z",
  width: 1080,
  height: 1920,
  has_backup: true,
  replaced_externally: false,
};

const wrapper = AppProviders;

function spec(overrides: Partial<ImageEditSpec> = {}): ImageEditSpec {
  return {
    fills: [],
    masks: [],
    crop: null,
    mirror_h: false,
    mirror_v: false,
    rotate: 0,
    scale: 1,
    fit: null,
    adjust: { ...RESTING_ADJUST },
    effect: null,
    auto_adjust: null,
    ...overrides,
  };
}

function decoded(width = 1920, height = 1080) {
  return { naturalWidth: width, naturalHeight: height } as HTMLImageElement;
}

function renderEdit(overrides: Partial<UseImageEditOptions> = {}) {
  const setEditMode = vi.fn<(editMode: boolean) => void>();
  const onEdited = vi.fn<() => void | Promise<void>>();
  const initial: UseImageEditOptions = {
    item: makeItem("sunset.png"),
    onEdited,
    editMode: true,
    setEditMode,
    ...overrides,
  };

  const view = renderHook((props: UseImageEditOptions) => useImageEdit(props), {
    wrapper,
    initialProps: initial,
  });

  return { ...view, setEditMode, onEdited, initial };
}

async function renderReady(overrides: Partial<UseImageEditOptions> = {}) {
  const view = renderEdit(overrides);
  await act(async () => {
    view.result.current.handleLoad(decoded());
  });
  return view;
}

beforeEach(() => {
  fetchStateMock.mockReset().mockResolvedValue({ path: PHOTO, has_backup: false, spec: null });
  applyMock.mockReset().mockResolvedValue(EDITED);
  revertMock.mockReset().mockResolvedValue({ ...EDITED, has_backup: false });
  autoMock.mockReset().mockResolvedValue({ suggestion: SUGGESTION });
});

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  installMockBackend();
});

describe("useImageEdit", () => {
  describe("checking the quality again", () => {
    const checkMock = vi.mocked(qualityApi.checkMediaQuality);
    const finding = { check: "low_resolution", severity: "error", message: "Too small." } as const;

    beforeEach(() => {
      checkMock.mockReset().mockResolvedValue({ item: makeItem("sunset.png") });
    });

    async function applyTurn(item: GalleryItem) {
      const view = await renderReady({ item });
      act(() => view.result.current.setEffect({ preset: "noir", strength: 1 }));
      act(() => view.result.current.apply());
      await waitFor(() => expect(view.onEdited).toHaveBeenCalled());
      return view;
    }

    it("tells when an edit of a flagged file did not solve its finding", async () => {
      const flagged = makeItem("sunset.png", { review: { quality_findings: [finding] } });
      checkMock.mockResolvedValue({ item: flagged });

      const { onEdited } = await applyTurn(flagged);

      expect(await screen.findByText(/sunset\.png still has a quality finding/)).toBeVisible();
      expect(checkMock).toHaveBeenCalledExactlyOnceWith(PHOTO);
      // Once for the edit, and again for the finding the check wrote.
      await waitFor(() => expect(onEdited).toHaveBeenCalledTimes(2));
    });

    it("leaves a file without findings alone", async () => {
      await applyTurn(makeItem("sunset.png"));
      expect(checkMock).not.toHaveBeenCalled();
    });
  });

  describe("readiness", () => {
    it("is not ready until the image reports a size", async () => {
      const { result } = renderEdit();

      expect(result.current.ready).toBe(false);

      await act(async () => result.current.handleLoad(decoded(800, 600)));

      expect(result.current.ready).toBe(true);
      expect(result.current.sourceWidth).toBe(800);
      expect(result.current.sourceHeight).toBe(600);
    });

    it("opens on an untouched draft", async () => {
      const { result } = await renderReady();

      expect(result.current.draft).toEqual({
        fills: [],
        masks: [],
        crop: { x: 0, y: 0, width: 1, height: 1 },
        mirrorH: false,
        mirrorV: false,
        rotate: 0,
        scale: 1,
        fit: null,
        adjust: { ...RESTING_ADJUST },
        autoAdjust: null,
        effect: null,
      });
      expect(result.current.dirty).toBe(false);
    });

    it("opens locked to the picture's own shape", async () => {
      const { result } = await renderReady();
      await waitFor(() => expect(result.current.ready).toBe(true));

      expect(result.current.aspectId).toBe("original");
      expect(result.current.aspectRatio).toBeCloseTo(1920 / 1080);
    });
  });

  describe("mode", () => {
    it("turns the mode on and off through the flag the dialog owns", async () => {
      const { result, setEditMode, rerender, initial } = await renderReady({ editMode: false });

      act(() => result.current.toggleEditMode());
      expect(setEditMode).toHaveBeenCalledWith(true);

      rerender({ ...initial, editMode: true });
      act(() => result.current.toggleEditMode());
      expect(setEditMode).toHaveBeenLastCalledWith(false);
    });

    it("puts the crop handles away on the way out", async () => {
      const { result } = await renderReady();

      act(() => result.current.setCropActive(true));
      act(() => result.current.exitEditMode());

      expect(result.current.cropActive).toBe(false);
    });

    it("refuses to leave while a render is in flight", async () => {
      let release!: (value: ImageEditResponse) => void;
      applyMock.mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      const { result, setEditMode } = await renderReady();

      act(() => result.current.rotateClockwise());
      act(() => result.current.apply());
      act(() => result.current.toggleEditMode());

      expect(setEditMode).not.toHaveBeenCalled();

      await act(async () => release(EDITED));
    });
  });

  describe("the draft", () => {
    it("toggles each mirror independently", async () => {
      const { result } = await renderReady();

      act(() => result.current.toggleMirrorH());
      expect(result.current.draft).toMatchObject({ mirrorH: true, mirrorV: false });

      act(() => result.current.toggleMirrorV());
      expect(result.current.draft).toMatchObject({ mirrorH: true, mirrorV: true });
    });

    it("mirrors along the visible axes when the image is turned a quarter", async () => {
      const { result } = await renderReady();

      act(() => result.current.rotateClockwise());
      // A 90-degree turn swaps source axes, so a screen horizontal flip toggles mirrorV.
      act(() => result.current.toggleMirrorH());
      expect(result.current.draft).toMatchObject({ rotate: 90, mirrorH: false, mirrorV: true });

      act(() => result.current.toggleMirrorV());
      expect(result.current.draft).toMatchObject({ rotate: 90, mirrorH: true, mirrorV: true });
    });

    it("applies named crop aspects in visible orientation after a quarter turn", async () => {
      const { result } = await renderReady();

      act(() => result.current.rotateClockwise());
      act(() => result.current.selectAspect("16:9"));

      expect(result.current.aspectId).toBe("16:9");
      expect(result.current.outputWidth / result.current.outputHeight).toBeCloseTo(16 / 9, 2);
      expect(result.current.aspectRatio).toBeCloseTo(9 / 16);
    });

    it("brings the handles out when a shape is picked, and shapes the rectangle", async () => {
      const { result } = await renderReady();

      act(() => result.current.selectAspect("1:1"));

      expect(result.current.cropActive).toBe(true);
      expect(result.current.aspectId).toBe("1:1");
      // A square out of a 16:9 frame is 1080 wide, which is 0.5625 of 1920.
      expect(result.current.draft.crop.width).toBeCloseTo(0.5625);
    });

    it("keeps the rectangle when the lock is released", async () => {
      const { result } = await renderReady();

      act(() => result.current.selectAspect("1:1"));
      const shaped = result.current.draft.crop;
      act(() => result.current.selectAspect("free"));

      expect(result.current.aspectId).toBe("free");
      expect(result.current.aspectRatio).toBeNull();
      expect(result.current.draft.crop).toEqual(shaped);
    });

    it("keeps a pinned Long side target across aspect, crop, and crop reset changes", async () => {
      const { result } = await renderReady();

      act(() => result.current.setLongSide?.(1024));
      expect(result.current.outputWidth).toBe(1024);
      expect(result.current.outputHeight).toBe(576);
      expect(result.current.sizeIntent).toEqual({ kind: "long", pixels: 1024 });

      act(() => result.current.selectAspect("1:1"));
      expect(result.current.outputWidth).toBe(1024);
      expect(result.current.outputHeight).toBe(1024);

      // Cropping below the target clamps at 1x instead of upscaling, then re-locks when widened.
      act(() => result.current.setCrop({ x: 0, y: 0, width: 800 / 1920, height: 600 / 1080 }));
      expect(result.current.draft.scale).toBe(1);
      expect(result.current.outputWidth).toBe(800);
      expect(result.current.outputHeight).toBe(600);

      act(() => result.current.resetCrop?.());
      expect(result.current.outputWidth).toBe(1024);
      expect(result.current.outputHeight).toBe(576);
    });

    it("releases a Long side pin after Undo and skips no-op scale updates in history", async () => {
      const { result } = await renderReady();

      act(() => result.current.setScale(1));
      expect(result.current.canUndo).toBe(false);

      act(() => result.current.setLongSide?.(1024));
      expect(result.current.outputWidth).toBe(1024);
      expect(result.current.canUndo).toBe(true);

      act(() => {
        result.current.undoDraft();
      });
      expect(result.current.draft.scale).toBe(1);
      expect(result.current.sizeIntent).toBeNull();

      // Cropping below 1024 and widening again must not resurrect the undone 1024 pin.
      act(() => result.current.setCrop({ x: 0, y: 0, width: 800 / 1920, height: 600 / 1080 }));
      act(() => result.current.resetCrop?.());
      expect(result.current.draft.scale).toBe(1);
      expect(result.current.outputWidth).toBe(1920);
    });
  });

  describe("adjust", () => {
    it("moves a tool onto the draft", async () => {
      const { result } = await renderReady();

      act(() => result.current.adjust.set("shadows", 0.3));
      act(() => result.current.adjust.set("hue", -40));

      expect(result.current.draft.adjust).toMatchObject({ shadows: 0.3, hue: -40 });
      expect(result.current.adjust.values).toBe(result.current.draft.adjust);
      expect(result.current.dirty).toBe(true);
    });

    it("resets every tool and the wand's reading without touching the geometry", async () => {
      const { result } = await renderReady();

      act(() => result.current.rotateClockwise());
      act(() => result.current.adjust.set("contrast", 0.5));
      await act(async () => result.current.adjust.activateAuto());
      act(() => result.current.adjust.reset());

      expect(result.current.draft.adjust).toEqual(RESTING_ADJUST);
      expect(result.current.draft.autoAdjust).toBeNull();
      expect(result.current.draft.rotate).toBe(90);
    });

    it("re-opens on the tools and the wand's reading stored beside the file", async () => {
      const reading = { amount: 0.7, suggestion: SUGGESTION };
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ adjust: { ...RESTING_ADJUST, vibrance: 0.4 }, auto_adjust: reading }),
      });
      const { result } = await renderReady();

      await waitFor(() => expect(result.current.draft.adjust.vibrance).toBe(0.4));
      expect(result.current.adjust.auto).toEqual(reading);
      expect(result.current.dirty).toBe(false);
    });

    it("asks about the draft the user sees, then adds the wand's reading on top", async () => {
      const { result } = await renderReady();
      act(() => result.current.setCrop({ x: 0.25, y: 0, width: 0.5, height: 1 }));
      act(() => result.current.adjust.set("exposure", 0.1));

      await act(async () => result.current.adjust.activateAuto());

      expect(autoMock).toHaveBeenCalledWith(
        PHOTO,
        expect.objectContaining({ crop: { x: 0.25, y: 0, width: 0.5, height: 1 } }),
      );
      expect(result.current.draft.adjust.exposure).toBeCloseTo(0.3);
      expect(result.current.draft.autoAdjust).toEqual({
        amount: 0.5,
        suggestion: SUGGESTION,
        base: { ...RESTING_ADJUST, exposure: 0.1 },
      });
      expect(result.current.adjust.autoPending).toBe(false);
    });

    it("drops a reading that lands after the item changed", async () => {
      let answer: (value: { suggestion: typeof SUGGESTION }) => void = () => {};
      autoMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const view = await renderReady();

      act(() => view.result.current.adjust.activateAuto());
      expect(view.result.current.adjust.autoPending).toBe(true);
      view.rerender({ ...view.initial, item: makeItem("forest.png") });
      await act(async () => answer({ suggestion: SUGGESTION }));

      expect(view.result.current.draft.adjust).toEqual(RESTING_ADJUST);
      expect(view.result.current.adjust.autoPending).toBe(false);
    });

    it.each(["resetDraft", "exitEditMode"] as const)(
      "drops a pending wand reading after %s",
      async (action) => {
        let answer!: (value: { suggestion: typeof SUGGESTION }) => void;
        autoMock.mockReturnValue(
          new Promise((resolve) => {
            answer = resolve;
          }),
        );
        const { result } = await renderReady();
        act(() => result.current.adjust.activateAuto());
        act(() => result.current[action]());
        await act(async () => answer({ suggestion: SUGGESTION }));
        expect(result.current.draft.adjust).toEqual(RESTING_ADJUST);
        expect(result.current.adjust.autoPending).toBe(false);
      },
    );
  });

  describe("effect", () => {
    it("marks the draft dirty and sends the chosen effect when applied", async () => {
      const effect = { preset: "cinema", strength: 0.7 } as const;
      const { result } = await renderReady();

      act(() => result.current.setEffect(effect));

      expect(result.current.draft.effect).toEqual(effect);
      expect(result.current.dirty).toBe(true);

      await act(async () => result.current.apply());

      await waitFor(() => expect(applyMock).toHaveBeenCalled());
      expect(applyMock.mock.calls[0][1]).toEqual(spec({ effect }));
      expect(revertMock).not.toHaveBeenCalled();
    });

    it("seeds from a stored effect and clears it without touching manual adjust values", async () => {
      const effect = { preset: "golden", strength: 0.6 } as const;
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ adjust: { ...RESTING_ADJUST, shadows: 0.2 }, effect }),
      });
      const { result } = await renderReady();

      await waitFor(() => expect(result.current.draft.effect).toEqual(effect));
      expect(result.current.draft.adjust.shadows).toBe(0.2);
      expect(result.current.dirty).toBe(false);

      act(() => result.current.setEffect(null));

      expect(result.current.draft.effect).toBeNull();
      expect(result.current.draft.adjust.shadows).toBe(0.2);
      expect(result.current.dirty).toBe(true);
    });
  });

  describe("blur regions", () => {
    it("sends the regions with the rest of the edit without falling through to Revert", async () => {
      const { result } = await renderReady();

      act(() => result.current.addMask());
      act(() => result.current.setMaskMode("pixelate"));
      act(() => result.current.apply());

      await waitFor(() => expect(applyMock).toHaveBeenCalled());
      const sent = applyMock.mock.calls[0][1];
      expect(sent.masks).toHaveLength(1);
      expect(sent.masks[0].mode).toBe("pixelate");
      expect(revertMock).not.toHaveBeenCalled();
    });
  });

  describe("seeding from what is on disk", () => {
    it("re-opens on the spec stored beside the file", async () => {
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ rotate: 180, mirror_v: true, scale: 0.5 }),
      });
      const { result } = await renderReady();

      await waitFor(() => expect(result.current.draft.rotate).toBe(180));
      expect(result.current.draft).toMatchObject({ mirrorV: true, scale: 0.5 });
      expect(result.current.hasBackup).toBe(true);
      // Already on disk, so there is nothing left to apply.
      expect(result.current.dirty).toBe(false);
    });

    it("re-opens on the kept fills, which undo and reset like any other change", async () => {
      const first = makeImageFill({ id: "1".repeat(32) });
      const second = makeImageFill({ id: "2".repeat(32), parent_id: first.id });
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ fills: [first, second], rotate: 90 }),
      });
      const { result } = await renderReady();
      await waitFor(() => expect(result.current.draft.fills).toHaveLength(2));
      expect(result.current.dirty).toBe(false);
      // The stage composites the saved fills: Adjust, crop and blur work on the filled picture.
      expect(result.current.fill.previewIds).toEqual([first.id, second.id]);

      act(() => result.current.undoFill());

      expect(result.current.draft.fills).toEqual([first]);
      expect(result.current.dirty).toBe(true);
      act(() => result.current.resetDraft());
      expect(result.current.draft.fills).toEqual([first, second]);
      expect(result.current.dirty).toBe(false);
    });

    it("applies a later turn with the saved fills, so no fill is generated again", async () => {
      const fill = makeImageFill();
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ fills: [fill] }),
      });
      const { result } = await renderReady();
      await waitFor(() => expect(result.current.draft.fills).toHaveLength(1));

      act(() => result.current.rotateClockwise());
      act(() => result.current.apply());

      await waitFor(() => expect(applyMock).toHaveBeenCalled());
      expect(applyMock.mock.calls[0][1]).toMatchObject({ fills: [fill], rotate: 90 });
    });

    it("lets a scale replace a fit the Resize job stored", async () => {
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ fit: { megapixels: 2, multiple: 32, mode: "larger" } }),
      });
      const { result } = await renderReady();
      await waitFor(() => expect(result.current.draft.fit).not.toBeNull());

      act(() => result.current.setScale(0.5));

      expect(result.current.draft).toMatchObject({ scale: 0.5, fit: null });
      expect(result.current.dirty).toBe(true);
    });

    it("restores the shape a stored crop was framed with", async () => {
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ crop: { x: 0.21875, y: 0, width: 0.5625, height: 1 } }),
      });
      const { result } = await renderReady();

      await waitFor(() => expect(result.current.aspectId).toBe("1:1"));
    });

    it("restores Long side intent from a stored bucket scale and Scale intent from a 50% scale", async () => {
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ scale: 1024 / 1920 }),
      });
      const first = await renderReady();

      await waitFor(() =>
        expect(first.result.current.sizeIntent).toEqual({ kind: "long", pixels: 1024 }),
      );

      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ scale: 0.5 }),
      });
      const second = renderEdit();
      await act(async () => {
        second.result.current.handleLoad(decoded(2048, 2048));
      });

      await waitFor(() =>
        expect(second.result.current.sizeIntent).toEqual({ kind: "scale", scale: 0.5 }),
      );
    });

    it("re-opens on the regions stored beside the file", async () => {
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({
          masks: [{ x: 0.1, y: 0.1, width: 0.3, height: 0.3, mode: "pixelate", strength: 0.065 }],
        }),
      });
      const { result } = await renderReady();

      await waitFor(() => expect(result.current.draft.masks).toHaveLength(1));
      expect(result.current.draft.masks[0]).toMatchObject({ mode: "pixelate", strength: 0.065 });
      expect(result.current.selectedMaskId).toBeNull();
      // Already on disk, so there is nothing left to apply.
      expect(result.current.dirty).toBe(false);
    });

    it("does not ask again for a file it is already showing", async () => {
      const { rerender, initial } = await renderReady();

      await waitFor(() => expect(fetchStateMock).toHaveBeenCalled());
      const calls = fetchStateMock.mock.calls.length;

      // A folder refresh hands back a new object for the same file.
      rerender({ ...initial, item: makeItem("sunset.png", { file: { size: 999 } }) });

      expect(fetchStateMock.mock.calls.length).toBe(calls);
    });

    it("waits for the saved edit before it can apply over it", async () => {
      let answer!: (state: { path: string; has_backup: boolean; spec: ImageEditSpec }) => void;
      fetchStateMock.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const { result } = await renderReady();

      expect(result.current.ready).toBe(false);
      act(() => result.current.rotateClockwise());
      act(() => result.current.apply());
      expect(applyMock).not.toHaveBeenCalled();

      const saved = spec({ crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, rotate: 90 });
      await act(async () => answer({ path: PHOTO, has_backup: true, spec: saved }));

      expect(result.current.ready).toBe(true);
      expect(result.current.draft.rotate).toBe(90);
      expect(result.current.draft.crop).toEqual(saved.crop);
    });

    it("stays quiet when there is nothing stored to read", async () => {
      fetchStateMock.mockRejectedValue(new Error("nope"));
      const { result } = await renderReady();

      await waitFor(() => expect(fetchStateMock).toHaveBeenCalled());
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(result.current.draft.rotate).toBe(0);
    });

    it("asks for nothing at all while the mode is off", async () => {
      await renderReady({ editMode: false });

      expect(fetchStateMock).not.toHaveBeenCalled();
    });
  });

  describe("navigation", () => {
    it("drops the draft when the item changes", async () => {
      const { result, rerender, initial } = await renderReady();

      act(() => result.current.rotateClockwise());
      rerender({ ...initial, item: makeItem("beach.png") });

      expect(result.current.draft.rotate).toBe(0);
      expect(result.current.ready).toBe(false);
    });

    it("survives the listing learning about the backup it just made", async () => {
      // Apply flips has_backup; resetting on it clears the frame size with nothing to fire load.
      const { result, rerender, initial } = await renderReady();

      act(() => result.current.rotateClockwise());
      rerender({ ...initial, item: makeItem("sunset.png", { edit: { has_backup: true } }) });

      expect(result.current.ready).toBe(true);
      expect(result.current.draft.rotate).toBe(90);
      expect(result.current.hasBackup).toBe(true);
    });

    it("keeps the crop tool armed across a swap, the way the mode itself sticks", async () => {
      const { result, rerender, initial } = await renderReady();

      act(() => result.current.setCropActive(true));
      rerender({ ...initial, item: makeItem("beach.png") });

      expect(result.current.cropActive).toBe(true);
    });
  });

  describe("apply", () => {
    it("posts the drafted spec and stays in the mode", async () => {
      const { result, onEdited, setEditMode } = await renderReady();

      act(() => result.current.rotateClockwise());
      act(() => result.current.toggleMirrorH());
      await act(async () => result.current.apply());

      await waitFor(() => expect(applyMock).toHaveBeenCalled());
      expect(applyMock.mock.calls[0][0]).toBe(PHOTO);
      expect(applyMock.mock.calls[0][1]).toEqual(spec({ rotate: 90, mirror_v: true }));
      await waitFor(() => expect(onEdited).toHaveBeenCalled());
      expect(setEditMode).not.toHaveBeenCalled();
    });

    it("reloads the folder before it records what is now on disk", async () => {
      const order: string[] = [];
      applyMock.mockImplementation(async () => {
        order.push("api");
        return EDITED;
      });
      const onEdited = vi.fn<() => Promise<void>>(async () => {
        order.push("reloaded");
      });
      const { result } = await renderReady({ onEdited });

      act(() => result.current.rotateClockwise());
      await act(async () => result.current.apply());

      await waitFor(() => expect(order).toEqual(["api", "reloaded"]));
    });

    it("goes quiet once the draft matches what it just wrote", async () => {
      const { result } = await renderReady();

      act(() => result.current.rotateClockwise());
      expect(result.current.dirty).toBe(true);

      await act(async () => result.current.apply());
      await waitFor(() => expect(result.current.dirty).toBe(false));

      act(() => result.current.toggleMirrorV());
      expect(result.current.dirty).toBe(true);
    });

    it("reports what it wrote", async () => {
      const { result } = await renderReady();

      act(() => result.current.rotateClockwise());
      await act(async () => result.current.apply());

      expect(await screen.findByRole("status")).toHaveTextContent(
        "Edited sunset.png - 1080 × 1920.",
      );
    });

    it("ignores a second click while the first render is still running", async () => {
      let release!: (value: ImageEditResponse) => void;
      applyMock.mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      const { result } = await renderReady();

      act(() => result.current.rotateClockwise());
      act(() => result.current.apply());
      act(() => result.current.apply());

      expect(applyMock).toHaveBeenCalledTimes(1);
      await act(async () => release(EDITED));
    });

    it("reports a failed render and stays in the mode", async () => {
      applyMock.mockRejectedValue(new Error("Truncated file"));
      const { result, setEditMode } = await renderReady();

      act(() => result.current.rotateClockwise());
      await act(async () => result.current.apply());

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not edit sunset.png: Truncated file",
      );
      expect(setEditMode).not.toHaveBeenCalled();
      // Still unwritten, so Apply has to stay reachable.
      expect(result.current.dirty).toBe(true);
      expect(result.current.applying).toBe(false);
    });

    it("writes to the file it started on, even after navigating away", async () => {
      let release!: (value: ImageEditResponse) => void;
      applyMock.mockReturnValue(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
      const { result, rerender, initial } = await renderReady();

      act(() => result.current.rotateClockwise());
      act(() => result.current.apply());
      rerender({ ...initial, item: makeItem("beach.png") });

      expect(applyMock.mock.calls[0][0]).toBe(PHOTO);
      await act(async () => release(EDITED));
    });

    it("keeps painted fill strokes when applying a non-identity edit", async () => {
      const { result } = await renderReady();

      act(() => result.current.setFillActive(true));
      act(() => {
        result.current.fill.addStroke({
          mode: "paint",
          radius: 24,
          points: [{ x: 100, y: 100 }],
        });
      });
      expect(result.current.fill.strokes).toHaveLength(1);

      act(() => result.current.rotateClockwise());
      await act(async () => result.current.apply());

      await waitFor(() => expect(applyMock).toHaveBeenCalledTimes(1));
      expect(result.current.fill.strokes).toHaveLength(1);
    });
  });

  describe("revert", () => {
    it("restores the original and forgets the spec", async () => {
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ rotate: 90 }),
      });
      const { result } = await renderReady();
      await waitFor(() => expect(result.current.draft.rotate).toBe(90));

      await act(async () => result.current.revert());

      await waitFor(() => expect(revertMock).toHaveBeenCalledWith(PHOTO));
      expect(result.current.draft.rotate).toBe(0);
      expect(result.current.hasBackup).toBe(false);
      expect(result.current.dirty).toBe(false);
    });

    it("puts the original back when every value is dialled to where it started", async () => {
      // Identity vs on-disk spec: an untouched source left Apply disabled on a return upright.
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ rotate: 90 }),
      });
      const { result } = await renderReady();
      await waitFor(() => expect(result.current.draft.rotate).toBe(90));

      act(() => result.current.rotateCounterClockwise());
      expect(result.current.dirty).toBe(true);

      await act(async () => result.current.apply());

      await waitFor(() => expect(revertMock).toHaveBeenCalledWith(PHOTO));
      expect(applyMock).not.toHaveBeenCalled();
    });

    it("reports a failed restore", async () => {
      revertMock.mockRejectedValue(new Error("No original is stored for this file"));
      const { result } = await renderReady();

      await act(async () => result.current.revert());

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not edit sunset.png: No original is stored for this file",
      );
    });
  });

  describe("reset", () => {
    it("goes back to what is on disk, not to an untouched draft", async () => {
      fetchStateMock.mockResolvedValue({
        path: PHOTO,
        has_backup: true,
        spec: spec({ rotate: 180 }),
      });
      const { result } = await renderReady();
      await waitFor(() => expect(result.current.draft.rotate).toBe(180));

      act(() => result.current.toggleMirrorH());
      act(() => result.current.resetDraft());

      expect(result.current.draft).toMatchObject({ rotate: 180, mirrorH: false });
      expect(result.current.dirty).toBe(false);
    });

    it("goes back to nothing at all on a file that was never edited", async () => {
      const { result } = await renderReady();

      act(() => result.current.rotateClockwise());
      act(() => result.current.resetDraft());

      expect(result.current.draft.rotate).toBe(0);
    });

    it("locks the crop to the picture's own shape again after a free crop and a turn", async () => {
      const { result } = await renderReady();
      await waitFor(() => expect(result.current.ready).toBe(true));

      act(() => result.current.selectAspect("free"));
      act(() => result.current.rotateClockwise());
      expect(result.current.aspectId).toBe("free");
      act(() => result.current.resetDraft());

      expect(result.current.aspectId).toBe("original");
      expect(result.current.aspectRatio).toBeCloseTo(1920 / 1080);
      expect(result.current.draft.rotate).toBe(0);
    });
  });

  describe("without an item", () => {
    it("writes nothing when there is no file to write to", async () => {
      const { result } = renderEdit({ item: undefined as unknown as GalleryItem });

      act(() => result.current.apply());

      expect(applyMock).not.toHaveBeenCalled();
      expect(result.current.applying).toBe(false);
    });
  });
});
