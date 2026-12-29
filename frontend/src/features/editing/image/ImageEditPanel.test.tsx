import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { ImageEditPanel } from "./ImageEditPanel";
import {
  emptyDraft,
  orientationOf,
  outputDimensions,
  type ImageEditDraft,
} from "@/features/editing/image/imageEdit";
import { DEFAULT_MASK_MODE, DEFAULT_MASK_STRENGTH, newMaskDraft } from "@/entities/edit/mask";
import { RESTING_ADJUST } from "@/entities/edit/colorAdjust";
import { makeAdjustControls } from "@/test/colorAdjustControls";
import { makeFillControls, makeImageFill } from "@/test/fillControls";
import type { ImageEdit } from "@/features/editing/image/useImageEdit";
import type { CropRect } from "@/shared/geometry/crop";
import type { MaskMode } from "@/entities/edit/mask";
import type { SizeFit } from "@/shared/types";

const SOURCE = { width: 1920, height: 1080 };

function makeEdit(overrides: Partial<ImageEdit> = {}): ImageEdit {
  const draft: ImageEditDraft = overrides.draft ?? emptyDraft();
  const output = outputDimensions(SOURCE, draft.crop, draft.rotate, draft.scale, draft.fit);

  return {
    editMode: true,
    ready: true,
    applying: false,
    draft,
    sourceWidth: SOURCE.width,
    sourceHeight: SOURCE.height,
    hasBackup: false,
    dirty: false,
    cropActive: false,
    maskActive: false,
    selectedMaskId: null,
    maskMode: DEFAULT_MASK_MODE,
    maskStrength: DEFAULT_MASK_STRENGTH,
    maskLimitReached: false,
    aspectId: "free",
    aspectRatio: null,
    orientation: orientationOf(draft),
    outputWidth: output.width,
    outputHeight: output.height,
    undoDraft: vi.fn<() => boolean>(),
    redoDraft: vi.fn<() => boolean>(),
    canUndo: false,
    canRedo: false,
    toggleEditMode: vi.fn<() => void>(),
    exitEditMode: vi.fn<() => void>(),
    setCrop: vi.fn<(crop: CropRect) => void>(),
    resetCrop: vi.fn<() => void>(),
    setCropActive: vi.fn<(active: boolean) => void>(),
    setMaskActive: vi.fn<(active: boolean) => void>(),
    selectMask: vi.fn<(maskId: string | null) => void>(),
    addMask: vi.fn<() => void>(),
    setMaskRect: vi.fn<(maskId: string, rect: CropRect) => void>(),
    setMaskMode: vi.fn<(mode: MaskMode) => void>(),
    setMaskStrength: vi.fn<(strength: number) => void>(),
    setMaskModeFor: vi.fn<(maskId: string, mode: MaskMode) => void>(),
    setMaskStrengthFor: vi.fn<(maskId: string, strength: number) => void>(),
    removeMask: vi.fn<(maskId: string) => void>(),
    clearMasks: vi.fn<() => void>(),
    selectAspect: vi.fn<(aspectId: string) => void>(),
    rotateClockwise: vi.fn<() => void>(),
    rotateCounterClockwise: vi.fn<() => void>(),
    toggleMirrorH: vi.fn<() => void>(),
    toggleMirrorV: vi.fn<() => void>(),
    resetRotateAndFlip: vi.fn<() => void>(),
    setEffect: vi.fn<ImageEdit["setEffect"]>(),
    setScale: vi.fn<(scale: number) => void>(),
    setFit: vi.fn<(fit: SizeFit | null) => void>(),
    adjust: makeAdjustControls({ values: draft.adjust }),
    fill: makeFillControls(),
    fillActive: false,
    setFillActive: vi.fn<(active: boolean) => void>(),
    undoFill: vi.fn<() => void>(),
    clearFills: vi.fn<() => void>(),
    pending: false,
    resetDraft: vi.fn<() => void>(),
    apply: vi.fn<() => void>(),
    revert: vi.fn<() => void>(),
    handleLoad: vi.fn<(image: HTMLImageElement) => void>(),
    ...overrides,
  };
}

function renderPanel(
  edit: ImageEdit,
  overrides: Partial<Parameters<typeof ImageEditPanel>[0]> = {},
) {
  const props = {
    edit,
    busy: false,
    onRevertRequested: vi.fn<() => void>(),
    ...overrides,
  };

  render(<ImageEditPanel {...props} />);
  return props;
}

function draftWith(overrides: Partial<ImageEditDraft>): ImageEditDraft {
  return { ...emptyDraft(), ...overrides };
}

function tools() {
  return within(screen.getByRole("tablist", { name: "Edit tools" }));
}

describe("ImageEditPanel", () => {
  describe("tools rail", () => {
    it("opens on Crop with five vertical rail tools and supports 1-5 shortcuts", async () => {
      const user = userEvent.setup();
      renderPanel(makeEdit());

      expect(tools().getByRole("tab", { name: "Crop" })).toHaveAttribute("aria-selected", "true");
      expect(tools().getAllByRole("tab")).toHaveLength(5);
      expect(screen.getByRole("heading", { name: "Crop and size" })).toBeInTheDocument();

      await user.keyboard("2");
      expect(tools().getByRole("tab", { name: "Color" })).toHaveAttribute("aria-selected", "true");
      await user.keyboard("3");
      expect(tools().getByRole("tab", { name: "Effects" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await user.keyboard("4");
      expect(tools().getByRole("tab", { name: "Masks" })).toHaveAttribute("aria-selected", "true");
      await user.keyboard("5");
      expect(tools().getByRole("tab", { name: "Fill" })).toHaveAttribute("aria-selected", "true");
    });

    it("leaves key 1 for 100% zoom instead of leaving Fill for Crop", async () => {
      const user = userEvent.setup();
      const onZoom100 = vi.fn<() => void>();
      const zoomListener = (event: KeyboardEvent) => {
        if (!event.defaultPrevented && event.key === "1") {
          event.preventDefault();
          onZoom100();
        }
      };

      renderPanel(makeEdit());
      await user.keyboard("5");
      expect(tools().getByRole("tab", { name: "Fill" })).toHaveAttribute("aria-selected", "true");

      // Mirrors useStageZoom registering its zoom listener after Fill becomes active.
      window.addEventListener("keydown", zoomListener);
      try {
        await user.keyboard("1");
      } finally {
        window.removeEventListener("keydown", zoomListener);
      }

      expect(tools().getByRole("tab", { name: "Fill" })).toHaveAttribute("aria-selected", "true");
      expect(onZoom100).toHaveBeenCalledTimes(1);
    });

    it("arms the active stage overlay when switching tools", async () => {
      const user = userEvent.setup();
      const edit = makeEdit();
      renderPanel(edit);

      expect(edit.setCropActive).toHaveBeenLastCalledWith(true);
      expect(edit.setMaskActive).toHaveBeenLastCalledWith(false);

      await user.click(tools().getByRole("tab", { name: "Masks" }));
      expect(edit.setMaskActive).toHaveBeenLastCalledWith(true);
      expect(edit.setCropActive).toHaveBeenLastCalledWith(false);

      await user.click(tools().getByRole("tab", { name: "Color" }));
      expect(edit.adjust.setActive).toHaveBeenLastCalledWith(true);
      expect(edit.setMaskActive).toHaveBeenLastCalledWith(false);

      await user.click(tools().getByRole("tab", { name: "Fill" }));
      expect(edit.setFillActive).toHaveBeenLastCalledWith(true);
      expect(edit.adjust.setActive).toHaveBeenLastCalledWith(false);
    });

    it.each([
      ["Crop", draftWith({ crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } })],
      ["Crop", draftWith({ rotate: 90 })],
      ["Crop", draftWith({ mirrorH: true })],
      ["Crop", draftWith({ mirrorV: true })],
      ["Crop", draftWith({ scale: 0.5 })],
      ["Masks", draftWith({ masks: [newMaskDraft("blur", 0.12, 0)] })],
      ["Color", draftWith({ adjust: { ...RESTING_ADJUST, tint: 0.2 } })],
      ["Effects", draftWith({ effect: { preset: "noir", strength: 0.5 } })],
      ["Fill", draftWith({ fills: [makeImageFill()] })],
    ])("marks %s as changed when off its default", (label, draft) => {
      renderPanel(makeEdit({ draft }));
      expect(tools().getByRole("tab", { name: `${label}, changed` })).toBeInTheDocument();
    });

    it("marks no tool as changed while everything is at rest", () => {
      renderPanel(makeEdit());
      expect(tools().queryByRole("tab", { name: /, changed$/ })).not.toBeInTheDocument();
    });
  });

  describe("crop, rotate, and saved size", () => {
    it("locks aspect ratios via toggle buttons and commits exact crop width/height on blur or Enter", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ aspectId: "original", aspectRatio: 16 / 9 });
      renderPanel(edit);

      await user.click(
        within(screen.getByRole("group", { name: "Aspect" })).getByRole("button", { name: "1:1" }),
      );
      expect(edit.selectAspect).toHaveBeenCalledWith("1:1");

      const width = screen.getByRole("textbox", { name: "Crop width" });
      expect(width).toHaveValue("1920");
      await user.clear(width);
      await user.type(width, "960");
      expect(edit.setCrop).not.toHaveBeenCalled();
      await user.keyboard("{Enter}");

      expect(vi.mocked(edit.setCrop).mock.lastCall?.[0]).toMatchObject({
        x: expect.closeTo(0.25, 6),
        width: expect.closeTo(0.5, 6),
        y: expect.closeTo(0.25, 6),
        height: expect.closeTo(0.5, 6),
      });
    });

    it("rotates and mirrors right inside the Crop and size panel", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ draft: draftWith({ mirrorH: true }) });
      renderPanel(edit);

      await user.click(screen.getByRole("button", { name: "Rotate left" }));
      expect(edit.rotateCounterClockwise).toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Rotate right" }));
      expect(edit.rotateClockwise).toHaveBeenCalled();

      const flipH = screen.getByRole("button", { name: "Flip horizontal" });
      expect(flipH).toHaveAttribute("aria-pressed", "true");
      await user.click(flipH);
      expect(edit.toggleMirrorH).toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Flip vertical" }));
      expect(edit.toggleMirrorV).toHaveBeenCalled();
    });

    it("switches Saved size across Keep, Scale, Long side, and MP with SizeFit grid controls", async () => {
      const user = userEvent.setup();
      const edit = makeEdit();
      renderPanel(edit);

      const savedSize = within(screen.getByRole("radiogroup", { name: "Saved size" }));
      await user.click(savedSize.getByRole("radio", { name: "Scale" }));
      expect(edit.setScale).toHaveBeenLastCalledWith(0.5);

      await user.click(savedSize.getByRole("radio", { name: "Long side" }));
      expect(vi.mocked(edit.setScale).mock.lastCall?.[0]).toBeCloseTo(1024 / 1920, 5);

      await user.click(savedSize.getByRole("radio", { name: "MP" }));
      expect(edit.setFit).toHaveBeenLastCalledWith({ megapixels: 1, multiple: 32, mode: "both" });
    });

    it("edits an active MP SizeFit budget and grid multiple", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({
        draft: draftWith({ fit: { megapixels: 2, multiple: 32, mode: "larger" } }),
      });
      renderPanel(edit);

      expect(screen.getByRole("slider", { name: "Megapixels" })).toHaveValue("2");
      await user.click(
        within(screen.getByRole("radiogroup", { name: "Multiple of" })).getByRole("radio", {
          name: "64",
        }),
      );
      expect(edit.setFit).toHaveBeenCalledWith({ megapixels: 2, multiple: 64, mode: "larger" });
    });

    it("resolves typed Output width against the turned frame", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ draft: draftWith({ rotate: 90 }) });
      renderPanel(edit);

      const outW = screen.getByRole("textbox", { name: "Output width" });
      await user.clear(outW);
      await user.type(outW, "540{Enter}");

      expect(vi.mocked(edit.setScale).mock.lastCall?.[0]).toBeCloseTo(0.5, 5);
    });
  });

  describe("masks", () => {
    async function openMasks(edit: ImageEdit) {
      const user = userEvent.setup();
      renderPanel(edit);
      await user.click(tools().getByRole("tab", { name: /^Masks/ }));
      return user;
    }

    it("adds, edits, removes, and clears mask cards", async () => {
      const mask = newMaskDraft("pixelate", 0.065, 0);
      const edit = makeEdit({
        draft: draftWith({ masks: [mask] }),
        selectedMaskId: mask.id,
      });
      const user = await openMasks(edit);

      await user.click(screen.getByRole("button", { name: "Add region" }));
      expect(edit.addMask).toHaveBeenCalled();

      const styleGroup = within(screen.getByRole("radiogroup", { name: "Mask 1 style" }));
      expect(styleGroup.getByRole("radio", { name: "Pixelate" })).toBeChecked();
      await user.click(styleGroup.getByRole("radio", { name: "Black" }));
      expect(edit.setMaskModeFor).toHaveBeenCalledWith(mask.id, "blackout");

      const strengthGroup = within(screen.getByRole("radiogroup", { name: "Mask 1 strength" }));
      expect(strengthGroup.getByRole("radio", { name: "Strong" })).toBeChecked();
      await user.click(strengthGroup.getByRole("radio", { name: "Max" }));
      expect(edit.setMaskStrengthFor).toHaveBeenCalledWith(mask.id, 0.12);

      await user.click(screen.getByRole("button", { name: "Remove mask 1" }));
      expect(edit.removeMask).toHaveBeenCalledWith(mask.id);

      await user.click(screen.getByRole("button", { name: "Clear" }));
      expect(edit.clearMasks).toHaveBeenCalled();
    });

    it("hides strength controls for a black mask and disables Add region at the limit", async () => {
      const mask = newMaskDraft("blackout", 0.035, 0);
      await openMasks(makeEdit({ draft: draftWith({ masks: [mask] }), maskLimitReached: true }));

      expect(screen.getByRole("button", { name: "Add region" })).toBeDisabled();
      expect(screen.queryByRole("radiogroup", { name: "Mask 1 strength" })).not.toBeInTheDocument();
    });
  });

  describe("fill", () => {
    async function openFill(edit: ImageEdit) {
      const user = userEvent.setup();
      renderPanel(edit);
      await user.click(tools().getByRole("tab", { name: /^Fill/ }));
      return user;
    }

    it("supports brush controls, shortcuts B/E/[/]/Ctrl+Z, instruction, quality, and Enter to generate", async () => {
      const fill = makeFillControls({
        strokes: [{ mode: "paint", radius: 4, points: [] }],
        canGenerate: true,
        generateBlocker: null,
      });
      const user = await openFill(makeEdit({ fill }));

      await user.keyboard("e");
      expect(fill.setBrushMode).toHaveBeenLastCalledWith("erase");
      await user.keyboard("b");
      expect(fill.setBrushMode).toHaveBeenLastCalledWith("paint");
      await user.keyboard("]");
      expect(fill.stepBrush).toHaveBeenLastCalledWith(1);
      await user.keyboard("{Control>}z{/Control}");
      expect(fill.undoStroke).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole("button", { name: "Clear" }));
      expect(fill.clearStrokes).toHaveBeenCalled();

      const instruction = screen.getByRole("textbox", { name: "Instruction" });
      await user.type(instruction, "bench{Enter}");
      expect(fill.generate).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole("radio", { name: "Fast" }));
      expect(fill.setPreset).toHaveBeenCalledWith("fast");
    });

    it("offers Keep fill, Regenerate, Before, Discard, and Undo last fill", async () => {
      const fill = makeFillControls({
        candidate: makeImageFill(),
        canGenerate: true,
        canPaint: false,
        pending: true,
      });
      const draft = draftWith({ fills: [makeImageFill(), makeImageFill({ id: "b".repeat(32) })] });
      const edit = makeEdit({ draft, fill, pending: true, dirty: true });
      const user = await openFill(edit);

      expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();

      const before = screen.getByRole("button", { name: "Before" });
      before.setPointerCapture = () => {};
      fireEvent.pointerDown(before);
      expect(fill.setShowBefore).toHaveBeenLastCalledWith(true);
      fireEvent.pointerUp(before);
      expect(fill.setShowBefore).toHaveBeenLastCalledWith(false);

      await user.click(screen.getByRole("button", { name: "Keep fill" }));
      expect(fill.keep).toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Discard" }));
      expect(fill.discard).toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Regenerate" }));
      expect(fill.generate).toHaveBeenCalled();
    });
  });

  describe("footer, change chips, and stage controls", () => {
    it("shows struck-through original dimensions, removable change chips, and jumps to a chip's tool", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({
        draft: draftWith({
          rotate: 90,
          scale: 0.5,
          adjust: { ...RESTING_ADJUST, exposure: 0.2, contrast: 0.1 },
          effect: { preset: "vivid", strength: 0.8 },
          masks: [newMaskDraft("blur", 0.035, 0)],
        }),
        dirty: true,
      });
      renderPanel(edit, { fileName: "sunset.png" });

      expect(screen.getByText("sunset.png")).toBeInTheDocument();
      expect(screen.getByText("1920 × 1080")).toBeInTheDocument();
      expect(screen.getByText("540 × 960")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Color, 2" }));
      expect(tools().getByRole("tab", { name: "Color, changed" })).toHaveAttribute(
        "aria-selected",
        "true",
      );

      await user.click(screen.getByRole("button", { name: "Remove Turn 90°" }));
      expect(edit.resetRotateAndFlip).toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "Remove Scale 50%" }));
      expect(edit.setScale).toHaveBeenCalledWith(1);

      await user.click(screen.getByRole("button", { name: "Remove Vivid 80%" }));
      expect(edit.setEffect).toHaveBeenCalledWith(null);

      await user.click(screen.getByRole("button", { name: "Remove 1 mask" }));
      expect(edit.clearMasks).toHaveBeenCalled();
    });

    it("wires Undo, Redo, and Hold for original in the stage control bar", async () => {
      const user = userEvent.setup();
      const onCompareChange = vi.fn<(comparing: boolean) => void>();
      const edit = makeEdit({
        draft: draftWith({ adjust: { ...RESTING_ADJUST, exposure: 0.25 } }),
        dirty: true,
        canUndo: true,
        canRedo: true,
      });
      renderPanel(edit, {
        stage: <div data-testid="mock-stage" />,
        onCompareChange,
      });

      await user.click(screen.getByRole("button", { name: "Undo" }));
      expect(edit.undoDraft).toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Redo" }));
      expect(edit.redoDraft).toHaveBeenCalled();

      const compare = screen.getByRole("button", { name: "Hold for original" });
      compare.setPointerCapture = () => {};
      fireEvent.pointerDown(compare);
      expect(onCompareChange).toHaveBeenLastCalledWith(true);
      expect(edit.adjust.setComparing).toHaveBeenLastCalledWith(true);
      fireEvent.pointerUp(compare);
      expect(onCompareChange).toHaveBeenLastCalledWith(false);
      expect(edit.adjust.setComparing).toHaveBeenLastCalledWith(false);
    });

    it("offers Revert only when a backup exists and swaps actions for Saving while applying", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ hasBackup: true, dirty: true });
      const props = renderPanel(edit);

      await user.click(screen.getByRole("button", { name: "Revert" }));
      expect(props.onRevertRequested).toHaveBeenCalled();

      renderPanel(makeEdit({ applying: true, dirty: true, hasBackup: true }));
      expect(screen.getByRole("status")).toHaveTextContent("Saving");
    });
  });
});
