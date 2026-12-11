import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { ImageEditPanel } from "./ImageEditPanel";
import { stageHintSlot } from "@/test/stageHintSlot";
import {
  emptyDraft,
  orientationOf,
  outputDimensions,
  type ImageEditDraft,
} from "@/features/gallery/lib/imageEdit";
import {
  DEFAULT_MASK_MODE,
  DEFAULT_MASK_STRENGTH,
  newMaskDraft,
} from "@/features/gallery/lib/mask";
import { RESTING_ADJUST } from "@/features/gallery/lib/colorAdjust";
import { makeAdjustControls } from "@/test/colorAdjustControls";
import { makeFillControls, makeImageFill } from "@/test/fillControls";
import type { ImageEdit } from "@/features/gallery/hooks/useImageEdit";
import type { CropRect } from "@/features/gallery/lib/crop";
import type { MaskMode } from "@/features/gallery/lib/mask";

const SOURCE = { width: 1920, height: 1080 };

function makeEdit(overrides: Partial<ImageEdit> = {}): ImageEdit {
  const draft: ImageEditDraft = overrides.draft ?? emptyDraft();
  const output = outputDimensions(SOURCE, draft.crop, draft.rotate, draft.scale);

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
    toggleEditMode: vi.fn<() => void>(),
    exitEditMode: vi.fn<() => void>(),
    setCrop: vi.fn<(crop: CropRect) => void>(),
    setCropActive: vi.fn<(active: boolean) => void>(),
    setMaskActive: vi.fn<(active: boolean) => void>(),
    selectMask: vi.fn<(maskId: string | null) => void>(),
    addMask: vi.fn<() => void>(),
    setMaskRect: vi.fn<(maskId: string, rect: CropRect) => void>(),
    setMaskMode: vi.fn<(mode: MaskMode) => void>(),
    setMaskStrength: vi.fn<(strength: number) => void>(),
    removeMask: vi.fn<(maskId: string) => void>(),
    clearMasks: vi.fn<() => void>(),
    selectAspect: vi.fn<(aspectId: string) => void>(),
    rotateClockwise: vi.fn<() => void>(),
    rotateCounterClockwise: vi.fn<() => void>(),
    toggleMirrorH: vi.fn<() => void>(),
    toggleMirrorV: vi.fn<() => void>(),
    setEffect: vi.fn<ImageEdit["setEffect"]>(),
    setScale: vi.fn<(scale: number) => void>(),
    adjust: makeAdjustControls({ values: draft.adjust }),
    fill: makeFillControls(),
    fillActive: false,
    setFillActive: vi.fn<(active: boolean) => void>(),
    undoFill: vi.fn<() => void>(),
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

  // In the dialog's stage slot, where the panel shows its hint.
  render(<ImageEditPanel {...props} />, { wrapper: stageHintSlot().wrapper });
  return props;
}

function draftWith(overrides: Partial<ImageEditDraft>): ImageEditDraft {
  return { ...emptyDraft(), ...overrides };
}

function tools() {
  return within(screen.getByRole("tablist", { name: "Editing tool" }));
}

describe("ImageEditPanel", () => {
  describe("tools", () => {
    it("shows the open tool's hint on the stage, with the keys its handles take", async () => {
      const user = userEvent.setup();
      renderPanel(makeEdit());
      const slot = () => screen.getByTestId("stage-hint-slot");

      expect(slot()).toHaveTextContent("Drag the frame or its handles");
      expect(slot()).toHaveTextContent("Bigger steps");

      await user.click(tools().getByRole("tab", { name: "Blur" }));
      expect(slot()).toHaveTextContent("drag it over what to hide");
      expect(slot()).toHaveTextContent("Remove");

      await user.click(tools().getByRole("tab", { name: "Rotate" }));
      expect(slot()).toHaveTextContent("quarter steps");
      expect(slot().querySelector(".stage-hint__keys")).toBeNull();

      await user.click(tools().getByRole("tab", { name: "Effects" }));
      expect(slot()).toHaveTextContent("Pick a style, then set how strongly it applies");

      await user.click(tools().getByRole("tab", { name: "Color" }));
      expect(slot()).toHaveTextContent("turn its ruler");
      expect(slot()).toHaveTextContent("Turn the ruler");
    });

    it.each([
      [{}, "let the wand fix levels and cast"],
      [{ autoPending: true }, "Measuring for Auto..."],
      [
        { auto: { amount: 1, suggestion: { ...RESTING_ADJUST, exposure: 0.2 } } },
        "its ruler sets how much",
      ],
    ])("follows the wand in the Color hint (%o)", async (adjust, message) => {
      const user = userEvent.setup();
      renderPanel(makeEdit({ adjust: makeAdjustControls(adjust) }));

      await user.click(tools().getByRole("tab", { name: "Color" }));

      expect(screen.getByRole("status")).toHaveTextContent(message);
    });

    it("opens on the crop tool", () => {
      renderPanel(makeEdit());

      expect(tools().getByRole("tab", { name: "Crop & size" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(screen.getByRole("radiogroup", { name: "Aspect" })).toBeInTheDocument();
    });

    it("sets the crop's exact width in pixels, the height following a locked aspect", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ aspectId: "original", aspectRatio: 16 / 9 });
      renderPanel(edit);

      const width = within(screen.getByRole("group", { name: "Crop" })).getByRole("spinbutton", {
        name: "W",
      });
      expect(width).toHaveValue(1920);
      await user.clear(width);
      await user.type(width, "960");
      // Typing waits for blur, or the frame would collapse to 9 px on the way to 960.
      expect(edit.setCrop).not.toHaveBeenCalled();
      await user.tab();

      expect(edit.selectAspect).not.toHaveBeenCalled();
      expect(vi.mocked(edit.setCrop).mock.lastCall?.[0]).toMatchObject({
        x: expect.closeTo(0.25, 6),
        width: expect.closeTo(0.5, 6),
        y: expect.closeTo(0.25, 6),
        height: expect.closeTo(0.5, 6),
      });
    });

    it("sets one crop side alone while the aspect is free", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ aspectId: "free", aspectRatio: null });
      renderPanel(edit);

      const height = within(screen.getByRole("group", { name: "Crop" })).getByRole("spinbutton", {
        name: "H",
      });
      await user.clear(height);
      await user.type(height, "540");
      await user.tab();

      expect(vi.mocked(edit.setCrop).mock.lastCall?.[0]).toMatchObject({
        width: 1,
        height: expect.closeTo(0.5, 6),
      });
    });

    it("commits a typed crop side on Enter", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ aspectId: "free", aspectRatio: null });
      renderPanel(edit);

      const width = within(screen.getByRole("group", { name: "Crop" })).getByRole("spinbutton", {
        name: "W",
      });
      await user.clear(width);
      await user.type(width, "960{Enter}");

      expect(vi.mocked(edit.setCrop).mock.lastCall?.[0]).toMatchObject({
        width: expect.closeTo(0.5, 6),
      });
    });

    it("shows the crop and the saved size in one tool", () => {
      renderPanel(makeEdit());

      expect(screen.getByRole("radiogroup", { name: "Scale" })).toBeInTheDocument();
      expect(screen.getByRole("radiogroup", { name: "Aspect" })).toBeInTheDocument();
    });

    it("explains the open tool, and says nothing where the controls speak for themselves", async () => {
      const user = userEvent.setup();
      renderPanel(makeEdit());
      expect(screen.getByText(/pick a ratio/)).toBeInTheDocument();

      await user.click(tools().getByRole("tab", { name: "Blur" }));
      expect(screen.queryByText(/pick a ratio/)).not.toBeInTheDocument();
      expect(screen.getByText(/drag it over what to hide/)).toBeInTheDocument();

      await user.click(tools().getByRole("tab", { name: "Color" }));
      expect(screen.queryByText(/drag it over what to hide/)).not.toBeInTheDocument();
    });

    it("arms the tool it opens on, rather than waiting to be switched away and back", () => {
      const edit = makeEdit();

      renderPanel(edit);

      expect(edit.setCropActive).toHaveBeenLastCalledWith(true);
      expect(edit.setMaskActive).toHaveBeenLastCalledWith(false);
    });

    it("arms the crop handles when the crop tool is selected, and stows them otherwise", async () => {
      const user = userEvent.setup();
      const edit = makeEdit();
      renderPanel(edit);

      await user.click(tools().getByRole("tab", { name: "Rotate" }));
      expect(edit.setCropActive).toHaveBeenLastCalledWith(false);

      await user.click(tools().getByRole("tab", { name: "Crop & size" }));
      expect(edit.setCropActive).toHaveBeenLastCalledWith(true);
    });

    it("arms the region handles the same way", async () => {
      const user = userEvent.setup();
      const edit = makeEdit();
      renderPanel(edit);

      await user.click(tools().getByRole("tab", { name: "Blur" }));
      expect(edit.setMaskActive).toHaveBeenLastCalledWith(true);
      expect(edit.setCropActive).toHaveBeenLastCalledWith(false);

      await user.click(tools().getByRole("tab", { name: "Crop & size" }));
      expect(edit.setMaskActive).toHaveBeenLastCalledWith(false);
    });

    it.each([
      ["Crop & size", draftWith({ crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } })],
      ["Rotate", draftWith({ rotate: 90 })],
      ["Rotate", draftWith({ mirrorH: true })],
      ["Rotate", draftWith({ mirrorV: true })],
      ["Crop & size", draftWith({ scale: 0.5 })],
      ["Blur", draftWith({ masks: [newMaskDraft("blur", 0.12, 0)] })],
      ["Color", draftWith({ adjust: { ...RESTING_ADJUST, tint: 0.2 } })],
    ])("says %s holds a value once it is off its default", (label, draft) => {
      // Collapsed, the tool is the only thing that can say it carries a change.
      renderPanel(makeEdit({ draft }));

      expect(tools().getByRole("tab", { name: `${label}, changed` })).toBeInTheDocument();
    });

    it("says nothing extra while every tool is at its default", () => {
      renderPanel(makeEdit());

      expect(tools().queryByRole("tab", { name: /, changed$/ })).not.toBeInTheDocument();
    });
  });

  describe("fill", () => {
    async function openFill(edit: ImageEdit) {
      const user = userEvent.setup();
      renderPanel(edit);
      await user.click(tools().getByRole("tab", { name: /^Fill/ }));
      return user;
    }

    it("arms the brush only while the fill tool is open", async () => {
      const edit = makeEdit();
      const user = await openFill(edit);

      expect(edit.setFillActive).toHaveBeenLastCalledWith(true);
      await user.click(tools().getByRole("tab", { name: "Crop & size" }));
      expect(edit.setFillActive).toHaveBeenLastCalledWith(false);
    });

    it("offers brush, eraser, size and the request with accessible names", async () => {
      const fill = makeFillControls({ strokes: [{ mode: "paint", radius: 4, points: [] }] });
      const user = await openFill(makeEdit({ fill }));

      await user.click(screen.getByRole("radio", { name: "Erase" }));
      expect(fill.setBrushMode).toHaveBeenCalledWith("erase");
      fireEvent.change(screen.getByRole("slider", { name: "Brush size" }), {
        target: { value: "0.05" },
      });
      expect(fill.setBrushFraction).toHaveBeenCalledWith(0.05);
      expect(screen.getByText("64 px")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Undo stroke" }));
      expect(fill.undoStroke).toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Clear selection" }));
      expect(fill.clearStrokes).toHaveBeenCalled();
      await user.type(screen.getByRole("textbox", { name: "Instruction" }), "a");
      expect(fill.setInstruction).toHaveBeenCalledWith("a");
      await user.click(screen.getByRole("radio", { name: "Fast" }));
      expect(fill.setPreset).toHaveBeenCalledWith("fast");
      // One instruction serves both: blank removes, words say what goes there.
      expect(screen.queryByRole("button", { name: "Replace" })).not.toBeInTheDocument();
    });

    it("switches brush and eraser with B and E, but not while typing the instruction", async () => {
      const fill = makeFillControls();
      const user = await openFill(makeEdit({ fill }));
      expect(screen.getByRole("radio", { name: "Paint" })).toHaveAttribute(
        "aria-keyshortcuts",
        "B",
      );
      expect(screen.getByRole("radio", { name: "Erase" })).toHaveAttribute(
        "aria-keyshortcuts",
        "E",
      );

      await user.keyboard("e");
      expect(fill.setBrushMode).toHaveBeenLastCalledWith("erase");
      await user.keyboard("b");
      expect(fill.setBrushMode).toHaveBeenLastCalledWith("paint");

      // A clicked option keeps focus, and its radio must not swallow the other key.
      await user.click(screen.getByRole("radio", { name: "Erase" }));
      expect(screen.getByRole("radio", { name: "Erase" })).toHaveFocus();
      await user.keyboard("b");
      expect(fill.setBrushMode).toHaveBeenLastCalledWith("paint");

      vi.mocked(fill.setBrushMode).mockClear();
      await user.type(screen.getByRole("textbox", { name: "Instruction" }), "be");
      expect(fill.setBrushMode).not.toHaveBeenCalled();
    });

    it("sizes the brush with [ and ], and undoes a stroke with Ctrl+Z outside the field", async () => {
      const fill = makeFillControls({ strokes: [{ mode: "paint", radius: 4, points: [] }] });
      const user = await openFill(makeEdit({ fill }));

      await user.keyboard("]");
      expect(fill.stepBrush).toHaveBeenLastCalledWith(1);
      await user.keyboard("[[");
      expect(fill.stepBrush).toHaveBeenLastCalledWith(-1);
      await user.keyboard("{Control>}z{/Control}");
      expect(fill.undoStroke).toHaveBeenCalledTimes(1);

      // In the instruction, Ctrl+Z undoes typing, as it does in any text field.
      await user.click(screen.getByRole("textbox", { name: "Instruction" }));
      await user.keyboard("{Control>}z{/Control}");
      expect(fill.undoStroke).toHaveBeenCalledTimes(1);
    });

    it("generates on Enter in the instruction, but only when Generate could", async () => {
      const ready = makeFillControls({ canGenerate: true, generateBlocker: null });
      const user = await openFill(makeEdit({ fill: ready }));

      await user.type(screen.getByRole("textbox", { name: "Instruction" }), "{Enter}");
      expect(ready.generate).toHaveBeenCalledTimes(1);
    });

    it("ignores Enter in the instruction while nothing is painted", async () => {
      const fill = makeFillControls();
      const user = await openFill(makeEdit({ fill }));

      await user.type(screen.getByRole("textbox", { name: "Instruction" }), "{Enter}");
      expect(fill.generate).not.toHaveBeenCalled();
    });

    it("leaves B and E alone while painting is locked", async () => {
      const fill = makeFillControls({ canPaint: false, generating: true, progress: "running" });
      const user = await openFill(makeEdit({ fill }));

      await user.keyboard("e");

      expect(fill.setBrushMode).not.toHaveBeenCalled();
    });

    it("swaps the tool hint for its own status once the picture is ready", async () => {
      await openFill(makeEdit());

      expect(screen.getByRole("button", { name: "Generate" })).toBeDisabled();
      expect(screen.getByRole("status")).toHaveTextContent("Paint over what you want to change.");
      expect(screen.queryByText(/Drag the frame/)).not.toBeInTheDocument();
    });

    it("swaps Generate for Cancel while a run is in progress", async () => {
      const fill = makeFillControls({ generating: true, progress: "running", canPaint: false });
      const user = await openFill(makeEdit({ fill }));

      expect(screen.queryByRole("button", { name: "Generate" })).not.toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Instruction" })).toBeDisabled();
      expect(screen.getByRole("radio", { name: "Paint" })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(fill.cancel).toHaveBeenCalled();
    });

    it("offers keep, discard, comparison and regenerate for a result", async () => {
      const fill = makeFillControls({
        candidate: makeImageFill(),
        canGenerate: true,
        canPaint: false,
        pending: true,
      });
      const user = await openFill(makeEdit({ fill, pending: true, dirty: true }));

      // Painting is settled, but the request stays to reword and regenerate.
      expect(screen.queryByRole("radio", { name: "Paint" })).not.toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Instruction" })).toBeEnabled();
      // Before is held like Adjust's compare, not toggled.
      const before = screen.getByRole("button", { name: "Before" });
      before.setPointerCapture = () => {};
      fireEvent.pointerDown(before);
      expect(fill.setShowBefore).toHaveBeenLastCalledWith(true);
      fireEvent.pointerUp(before);
      expect(fill.setShowBefore).toHaveBeenLastCalledWith(false);
      await user.click(screen.getByRole("button", { name: "Regenerate" }));
      expect(fill.generate).toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Discard" }));
      expect(fill.discard).toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Keep fill" }));
      expect(fill.keep).toHaveBeenCalled();
      // Apply never takes an undecided result; Reset drops it.
      expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Reset" })).toBeEnabled();
    });

    it("will not keep a result whose parent fill was undone", async () => {
      const fill = makeFillControls({ candidate: makeImageFill(), candidateStale: true });
      await openFill(makeEdit({ fill }));

      expect(screen.getByRole("button", { name: "Keep fill" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Before" })).toBeDisabled();
    });

    it("undoes the newest kept fill and counts them in the output line", async () => {
      const draft = draftWith({ fills: [makeImageFill(), makeImageFill({ id: "b".repeat(32) })] });
      const edit = makeEdit({ draft });
      const user = await openFill(edit);

      expect(tools().getByRole("tab", { name: "Fill, changed" })).toBeInTheDocument();
      expect(screen.getByText("2 fills")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Undo last fill" }));
      expect(edit.undoFill).toHaveBeenCalled();
    });
  });

  describe("rotate", () => {
    async function openRotate() {
      const user = userEvent.setup();
      await user.click(tools().getByRole("tab", { name: /^Rotate/ }));
      return user;
    }

    it.each([
      ["Rotate left", "rotateCounterClockwise"],
      ["Rotate right", "rotateClockwise"],
    ] as const)("turns through %s", async (label, method) => {
      const edit = makeEdit();
      renderPanel(edit);
      const user = await openRotate();

      await user.click(screen.getByRole("button", { name: label }));

      expect(edit[method]).toHaveBeenCalled();
    });

    it("offers the quarter turns alone, since two of one are a half turn", async () => {
      renderPanel(makeEdit());
      await openRotate();

      expect(screen.queryByRole("button", { name: "180°" })).not.toBeInTheDocument();
    });

    it("leaves the quarter turns unpressed, because they compose rather than latch", async () => {
      renderPanel(makeEdit({ draft: draftWith({ rotate: 90 }) }));
      await openRotate();

      expect(screen.getByRole("button", { name: "Rotate right" })).not.toHaveAttribute(
        "aria-pressed",
      );
    });

    it.each([
      ["Flip horizontal", "toggleMirrorH", { mirrorH: true }],
      ["Flip vertical", "toggleMirrorV", { mirrorV: true }],
    ] as const)("holds %s pressed while it is on", async (label, method, applied) => {
      const edit = makeEdit({ draft: draftWith(applied) });
      renderPanel(edit);
      const user = await openRotate();

      const button = screen.getByRole("button", { name: label });
      expect(button).toHaveAttribute("aria-pressed", "true");

      await user.click(button);
      expect(edit[method]).toHaveBeenCalled();
    });
  });

  describe("crop", () => {
    it("locks the rectangle to a listed shape", async () => {
      const user = userEvent.setup();
      const edit = makeEdit();
      renderPanel(edit);

      await user.click(within(screen.getByRole("radiogroup", { name: "Aspect" })).getByText("1:1"));

      expect(edit.selectAspect).toHaveBeenCalledWith("1:1");
    });

    it("shows which shape the rectangle already has", () => {
      renderPanel(makeEdit({ aspectId: "16:9" }));

      const aspects = within(screen.getByRole("radiogroup", { name: "Aspect" }));
      expect(aspects.getByRole("radio", { name: "16:9" })).toBeChecked();
      expect(aspects.getByRole("radio", { name: "Free" })).not.toBeChecked();
    });
  });

  describe("blur", () => {
    async function openBlur(edit: ImageEdit) {
      const user = userEvent.setup();
      renderPanel(edit);
      await user.click(tools().getByRole("tab", { name: /^Blur/ }));
      return user;
    }

    it("adds a region", async () => {
      const edit = makeEdit();
      const user = await openBlur(edit);

      await user.click(screen.getByRole("button", { name: "Add" }));

      expect(edit.addMask).toHaveBeenCalled();
    });

    it("stops offering to add one past the cap", async () => {
      const edit = makeEdit({ maskLimitReached: true });
      await openBlur(edit);

      expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    });

    it("switches the selected region between blurred and pixelated", async () => {
      const edit = makeEdit();
      const user = await openBlur(edit);

      const styles = within(screen.getByRole("radiogroup", { name: "Blur style" }));
      await user.click(styles.getByRole("radio", { name: "Pixelate" }));

      expect(edit.setMaskMode).toHaveBeenCalledWith("pixelate");
    });

    it("blacks a region out", async () => {
      const edit = makeEdit();
      const user = await openBlur(edit);

      const styles = within(screen.getByRole("radiogroup", { name: "Blur style" }));
      await user.click(styles.getByRole("radio", { name: "Blackout" }));
      expect(edit.setMaskMode).toHaveBeenCalledWith("blackout");
    });

    it("stops offering a strength that would do nothing to a blackout", async () => {
      await openBlur(makeEdit({ maskMode: "blackout" }));

      const strengths = within(screen.getByRole("radiogroup", { name: "Strength" }));
      expect(strengths.getByRole("radio", { name: "Medium" })).toBeDisabled();
    });

    it("leaves the strengths alive for a mode that measures one", async () => {
      await openBlur(makeEdit({ maskMode: "pixelate" }));

      const strengths = within(screen.getByRole("radiogroup", { name: "Strength" }));
      expect(strengths.getByRole("radio", { name: "Medium" })).toBeEnabled();
    });

    it("shows which style and strength the selected region carries", async () => {
      const mask = { ...newMaskDraft("pixelate", 0.065, 0) };
      const edit = makeEdit({
        draft: draftWith({ masks: [mask] }),
        selectedMaskId: mask.id,
        maskMode: "pixelate",
        maskStrength: 0.065,
      });
      await openBlur(edit);

      const styles = within(screen.getByRole("radiogroup", { name: "Blur style" }));
      expect(styles.getByRole("radio", { name: "Pixelate" })).toBeChecked();
      const strengths = within(screen.getByRole("radiogroup", { name: "Strength" }));
      expect(strengths.getByRole("radio", { name: "Strong" })).toBeChecked();
    });

    it("sets the strength", async () => {
      const edit = makeEdit();
      const user = await openBlur(edit);

      const strengths = within(screen.getByRole("radiogroup", { name: "Strength" }));
      await user.click(strengths.getByRole("radio", { name: "Max" }));

      expect(edit.setMaskStrength).toHaveBeenCalledWith(0.12);
    });

    it("has nothing to clear until a region is there", async () => {
      await openBlur(makeEdit());

      expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();
    });

    it("clears every region at once", async () => {
      const mask = newMaskDraft("blur", 0.12, 0);
      const edit = makeEdit({
        draft: draftWith({ masks: [mask] }),
        selectedMaskId: mask.id,
      });
      const user = await openBlur(edit);

      await user.click(screen.getByRole("button", { name: "Clear" }));

      expect(edit.clearMasks).toHaveBeenCalled();
    });
  });

  describe("adjust", () => {
    async function openAdjust() {
      const user = userEvent.setup();
      await user.click(tools().getByRole("tab", { name: /^Color/ }));
      return user;
    }

    it("arms the preview's inspect mode only while the tab is open", async () => {
      const edit = makeEdit();
      renderPanel(edit);

      await openAdjust();
      expect(edit.adjust.setActive).toHaveBeenLastCalledWith(true);

      await userEvent.setup().click(tools().getByRole("tab", { name: /^Crop/ }));
      expect(edit.adjust.setActive).toHaveBeenLastCalledWith(false);
    });

    it("moves the selected tool from the dial", async () => {
      const edit = makeEdit();
      renderPanel(edit);
      const user = await openAdjust();

      await user.click(screen.getByRole("tab", { name: "Shadows" }));
      fireEvent.keyDown(screen.getByRole("slider", { name: "Shadows" }), { key: "ArrowRight" });

      expect(edit.adjust.set).toHaveBeenCalledWith("shadows", 0.01);
    });

    it("says so in the summary once a tool has moved", () => {
      renderPanel(makeEdit({ draft: draftWith({ adjust: { ...RESTING_ADJUST, tint: 0.2 } }) }));

      expect(screen.getByText("Adjusted")).toBeInTheDocument();
    });
  });

  describe("size", () => {
    async function openSize() {
      const user = userEvent.setup();
      await user.click(tools().getByRole("tab", { name: /^Crop & size/ }));
      return user;
    }

    const output = (side: "W" | "H") =>
      within(screen.getByRole("group", { name: "Output" })).getByLabelText(side);

    it("sets a scale from a preset", async () => {
      const edit = makeEdit();
      renderPanel(edit);
      const user = await openSize();

      await user.click(within(screen.getByRole("radiogroup", { name: "Scale" })).getByText("50%"));

      expect(edit.setScale).toHaveBeenCalledWith(0.5);
    });

    it("shows a stored fit as a pressed preset that a click clears", async () => {
      const edit = makeEdit({
        draft: draftWith({ fit: { megapixels: 2, multiple: 32, mode: "larger" } }),
      });
      renderPanel(edit);
      const user = await openSize();

      const fit = within(screen.getByRole("group", { name: "Fit" })).getByRole("button", {
        name: "up to 2 MP, 32 px grid",
      });
      expect(fit).toHaveAttribute("aria-pressed", "true");
      expect(
        within(screen.getByRole("radiogroup", { name: "Scale" })).getByRole("radio", {
          name: "100%",
        }),
      ).not.toBeChecked();

      await user.click(fit);

      expect(edit.setScale).toHaveBeenCalledWith(1);
    });

    it("shows the output size in both fields", async () => {
      renderPanel(makeEdit({ draft: draftWith({ scale: 0.5 }) }));
      await openSize();

      expect(output("W")).toHaveValue(960);
      expect(output("H")).toHaveValue(540);
    });

    it("resolves a typed width into the one scale the spec carries", async () => {
      const edit = makeEdit();
      renderPanel(edit);
      await openSize();

      fireEvent.change(output("W"), { target: { value: "960" } });

      expect(vi.mocked(edit.setScale).mock.calls[0][0]).toBeCloseTo(0.5);
    });

    it("measures a typed width against the turned frame", async () => {
      // Sideways, 1080 is the whole width; resolving 540 against unrotated 1920 would shrink it by half.
      const edit = makeEdit({ draft: draftWith({ rotate: 90 }) });
      renderPanel(edit);
      await openSize();

      fireEvent.change(output("W"), { target: { value: "540" } });

      expect(vi.mocked(edit.setScale).mock.calls[0][0]).toBeCloseTo(0.5);
    });

    it("lets a width be typed without snapping back to the last output size", async () => {
      const edit = makeEdit();
      renderPanel(edit);
      await openSize();

      fireEvent.change(output("W"), { target: { value: "9" } });

      expect(output("W")).toHaveValue(9);
    });

    it("does not treat a cleared field as a scale of zero", async () => {
      const edit = makeEdit();
      renderPanel(edit);
      await openSize();

      fireEvent.change(output("W"), { target: { value: "" } });

      expect(edit.setScale).not.toHaveBeenCalled();
    });
  });

  describe("the output readout", () => {
    it("says what the file measures now and what it will measure", () => {
      renderPanel(makeEdit({ draft: draftWith({ scale: 0.5 }) }));

      const readout = screen.getByText("Size").parentElement!;
      expect(within(readout).getByText("1920 × 1080")).toHaveClass("edit-panel__output-from");
      expect(within(readout).getByText("960 × 540")).toHaveClass("edit-panel__output-value");
      expect(readout).toHaveTextContent("0.52 MP");
    });

    it("shows an untouched size once, with nothing to compare it with", () => {
      renderPanel(makeEdit());

      const readout = screen.getByText("Size").parentElement!;
      expect(within(readout).getByText("1920 × 1080")).toHaveClass("edit-panel__output-value");
      expect(readout.querySelector(".edit-panel__output-from")).toBeNull();
    });

    it("swaps the axes under a quarter turn", () => {
      renderPanel(makeEdit({ draft: draftWith({ rotate: 90 }) }));

      expect(screen.getByText("1080 × 1920")).toBeInTheDocument();
    });

    it("names the angle only once there is one", () => {
      renderPanel(makeEdit());
      expect(screen.queryByText(/°/)).not.toBeInTheDocument();
    });

    it("spells out the turn and the mirrors together", () => {
      renderPanel(makeEdit({ draft: draftWith({ rotate: 270, mirrorH: true }) }));

      expect(screen.getByText(/270°/)).toHaveTextContent("mirrored");
    });

    it("says the tools are still loading before the image has decoded", () => {
      renderPanel(makeEdit({ ready: false }));

      expect(screen.getByText("The tools load with the image.")).toBeInTheDocument();
    });
  });

  describe("the actions", () => {
    it("keeps Apply and Reset away until something has changed", () => {
      renderPanel(makeEdit({ dirty: false }));

      expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();
    });

    it("writes on Apply and goes back on Reset", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ dirty: true });
      renderPanel(edit);

      await user.click(screen.getByRole("button", { name: "Apply" }));
      await user.click(screen.getByRole("button", { name: "Reset" }));

      expect(edit.apply).toHaveBeenCalled();
      expect(edit.resetDraft).toHaveBeenCalled();
    });

    it("offers Revert only when an original is stored", () => {
      renderPanel(makeEdit({ hasBackup: false }));
      expect(screen.queryByRole("button", { name: /Revert/ })).not.toBeInTheDocument();
    });

    it("asks the dialog to confirm a revert rather than doing it", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ hasBackup: true });
      const props = renderPanel(edit);

      await user.click(screen.getByRole("button", { name: "Revert original" }));

      expect(props.onRevertRequested).toHaveBeenCalled();
      expect(edit.revert).not.toHaveBeenCalled();
    });

    it("locks every control until the image has decoded", () => {
      renderPanel(makeEdit({ ready: false, dirty: true, hasBackup: true }));

      expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Revert original" })).toBeDisabled();
    });

    it("locks the panel while it is busy elsewhere in the dialog", () => {
      renderPanel(makeEdit({ dirty: true, hasBackup: true }), { busy: true });

      expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Revert original" })).toBeDisabled();
      expect(tools().getByRole("tab", { name: "Rotate" })).toBeDisabled();
    });

    it("says it is saving instead of offering the actions, with nothing to cancel", () => {
      // Unlike the video panel, a Pillow pass finishes in the request: no progress or cancel.
      renderPanel(makeEdit({ applying: true, dirty: true, hasBackup: true }));

      expect(screen.getByRole("status")).toHaveTextContent("Saving");
      expect(screen.queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    });
  });
});
