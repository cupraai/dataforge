import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ImageEditStage } from "./ImageEditStage";
import {
  emptyDraft,
  orientationOf,
  outputDimensions,
  type ImageEditDraft,
} from "@/features/gallery/lib/imageEdit";
import { DEFAULT_MASK_MODE, DEFAULT_MASK_STRENGTH } from "@/features/gallery/lib/mask";
import { makeAdjustControls } from "@/test/colorAdjustControls";
import { makeFillControls } from "@/test/fillControls";
import type { ImageEdit } from "@/features/gallery/hooks/useImageEdit";
import type { CropRect } from "@/features/gallery/lib/crop";
import type { MaskMode } from "@/features/gallery/lib/mask";

const SOURCE = { width: 1600, height: 1200 };

/** jsdom has no PointerEvent; without this, pointerId and button are dropped on middle drags. */
class PointerEventPolyfill extends MouseEvent {
  readonly pointerId: number;

  constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}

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

function renderStage(overrides: Partial<ImageEdit> = {}) {
  const edit = makeEdit(overrides);
  const view = render(<ImageEditStage edit={edit} path="photo.png" alt="Photo" disabled={false} />);
  const stage = view.container.querySelector<HTMLDivElement>(".image-edit-stage")!;
  const canvas = view.container.querySelector<HTMLDivElement>(".image-edit-stage__canvas")!;

  // jsdom lays out nothing; give the stage and canvas fixed sizes so zoom math runs.
  Object.defineProperty(stage, "offsetWidth", { value: 800, configurable: true });
  Object.defineProperty(stage, "offsetHeight", { value: 600, configurable: true });
  Object.defineProperty(canvas, "offsetWidth", { value: 400, configurable: true });
  Object.defineProperty(canvas, "offsetHeight", { value: 300, configurable: true });
  stage.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
  stage.setPointerCapture = () => {};
  stage.hasPointerCapture = () => true;
  stage.releasePointerCapture = () => {};

  return { ...view, edit, stage, canvas };
}

function wheel(
  stage: HTMLElement,
  clientX: number,
  clientY: number,
  deltaY: number,
  altKey = false,
) {
  const event = new WheelEvent("wheel", { clientX, clientY, deltaY, altKey, cancelable: true });
  act(() => {
    stage.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  vi.stubGlobal("PointerEvent", PointerEventPolyfill);
});

describe("ImageEditStage", () => {
  it("zooms on wheel and shows ZoomBadge only while fillActive is true", () => {
    const inactive = renderStage({ fillActive: false });
    wheel(inactive.stage, 400, 300, -100);

    expect(inactive.canvas.style.getPropertyValue("--edit-zoom")).toBe("1");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fit" })).not.toBeInTheDocument();
    inactive.unmount();

    const active = renderStage({ fillActive: true });
    wheel(active.stage, 400, 300, -100);

    expect(Number(active.canvas.style.getPropertyValue("--edit-zoom"))).toBeGreaterThan(1);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fit" })).toBeInTheDocument();
  });

  it("hands Alt+wheel to fill.stepBrush without changing zoom", () => {
    const { edit, stage, canvas } = renderStage({ fillActive: true });

    wheel(stage, 400, 300, -100, true);
    wheel(stage, 400, 300, 100, true);

    expect(vi.mocked(edit.fill.stepBrush).mock.calls).toEqual([[1], [-1]]);
    expect(canvas.style.getPropertyValue("--edit-zoom")).toBe("1");
    expect(screen.queryByRole("button", { name: "Fit" })).not.toBeInTheDocument();
  });

  it("pans with a middle-button drag by updating --edit-pan-x and --edit-pan-y", () => {
    const { stage, canvas } = renderStage({ fillActive: true });
    wheel(stage, 400, 300, -500);

    fireEvent.pointerDown(stage, { button: 1, pointerId: 1, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(stage, { button: 1, pointerId: 1, clientX: 460, clientY: 310 });
    fireEvent.pointerUp(stage, { button: 1, pointerId: 1, clientX: 460, clientY: 310 });

    expect(parseFloat(canvas.style.getPropertyValue("--edit-pan-x"))).toBeCloseTo(60);
    expect(parseFloat(canvas.style.getPropertyValue("--edit-pan-y"))).toBeCloseTo(10);
  });

  it("resets zoom to 1 and hides ZoomBadge when Fit is clicked", async () => {
    const user = userEvent.setup();
    const { stage, canvas } = renderStage({ fillActive: true });
    wheel(stage, 500, 375, -300);

    expect(Number(canvas.style.getPropertyValue("--edit-zoom"))).toBeGreaterThan(1);

    await user.click(screen.getByRole("button", { name: "Fit" }));

    expect(canvas.style.getPropertyValue("--edit-zoom")).toBe("1");
    expect(canvas.style.getPropertyValue("--edit-pan-x")).toBe("0px");
    expect(canvas.style.getPropertyValue("--edit-pan-y")).toBe("0px");
    expect(screen.queryByRole("button", { name: "Fit" })).not.toBeInTheDocument();
  });
});
