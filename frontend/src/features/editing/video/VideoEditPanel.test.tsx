import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import { VideoEditPanel } from "./VideoEditPanel";
import { emptyDraft, type VideoEditDraft } from "@/features/editing/video/videoEdit";
import { DEFAULT_MASK_MODE, DEFAULT_MASK_STRENGTH, newMaskDraft } from "@/entities/edit/mask";
import type { VideoEdit } from "@/features/editing/video/useVideoEdit";
import { RESTING_ADJUST } from "@/entities/edit/colorAdjust";
import { makeAdjustControls } from "@/test/colorAdjustControls";
import type { CropRect } from "@/shared/geometry/crop";
import type { MaskMode } from "@/entities/edit/mask";
import type { SizeFit } from "@/shared/types";

const optionText = (radio: HTMLElement) => radio.closest("label")?.textContent?.trim();

function makeEdit(overrides: Partial<VideoEdit> = {}): VideoEdit {
  const draft: VideoEditDraft = overrides.draft ?? emptyDraft(12);

  return {
    activeMediaRef: { current: null },
    pending: false,
    editMode: true,
    ready: true,
    applying: false,
    progress: null,
    draft,
    duration: 12,
    frameDuration: 1 / 30,
    sourceWidth: 1920,
    sourceHeight: 1080,
    hasAudio: true,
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
    muted: true,
    playing: false,
    playheadTime: 0,
    playheadRef: { current: null },
    outputWidth: 1920,
    outputHeight: 1080,
    outputSeconds: 12,
    preparingPreview: false,
    previewError: null,
    measuring: false,
    previewLimited: false,
    setComparing: vi.fn<(comparing: boolean) => void>(),
    undoDraft: vi.fn<() => boolean>(),
    redoDraft: vi.fn<() => boolean>(),
    canUndo: false,
    canRedo: false,
    toggleEditMode: vi.fn<() => void>(),
    exitEditMode: vi.fn<() => void>(),
    setTrimStart: vi.fn<(seconds: number) => void>(),
    setTrimEnd: vi.fn<(seconds: number) => void>(),
    setTrimStartAtPlayhead: vi.fn<() => void>(),
    setTrimEndAtPlayhead: vi.fn<() => void>(),
    setTrimLength: vi.fn<(seconds: number) => void>(),
    resetTrim: vi.fn<() => void>(),
    setFrameRate: vi.fn<VideoEdit["setFrameRate"]>(),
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
    toggleMuted: vi.fn<() => void>(),
    setSpeed: vi.fn<(speed: number) => void>(),
    setEffect: vi.fn<VideoEdit["setEffect"]>(),
    setScale: vi.fn<(scale: number) => void>(),
    setFit: vi.fn<(fit: SizeFit | null) => void>(),
    setVolume: vi.fn<(volume: number) => void>(),
    setFadeIn: vi.fn<(seconds: number) => void>(),
    setFadeOut: vi.fn<(seconds: number) => void>(),
    resetFades: vi.fn<() => void>(),
    setFadeCurve: vi.fn<VideoEdit["setFadeCurve"]>(),
    setLevel: vi.fn<VideoEdit["setLevel"]>(),
    setPitch: vi.fn<(semitones: number) => void>(),
    setAudioEffects: vi.fn<VideoEdit["setAudioEffects"]>(),
    resetEq: vi.fn<() => void>(),
    adjust: makeAdjustControls({ values: draft.adjust }),
    seekTo: vi.fn<(seconds: number) => void>(),
    togglePlay: vi.fn<() => void>(),
    resetDraft: vi.fn<() => void>(),
    apply: vi.fn<() => void>(),
    cancel: vi.fn<() => void>(),
    revert: vi.fn<() => void>(),
    handleLoadedMetadata: vi.fn<(video: HTMLVideoElement) => void>(),
    ...overrides,
  };
}

function renderPanel(
  edit: VideoEdit,
  overrides: Partial<Parameters<typeof VideoEditPanel>[0]> = {},
) {
  const props = {
    edit,
    busy: false,
    onRevertRequested: vi.fn<() => void>(),
    ...overrides,
  };

  render(<VideoEditPanel {...props} />);
  return props;
}

const tool = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name}`) });

describe("VideoEditPanel", () => {
  describe("tools", () => {
    it("opens on Trim with seven rail tools and shows one tool panel at a time", () => {
      renderPanel(makeEdit());

      expect(tool("Trim")).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("button", { name: "Start here" })).toBeInTheDocument();
      expect(screen.queryByRole("textbox", { name: "Speed value" })).not.toBeInTheDocument();

      fireEvent.click(tool("Speed"));

      expect(screen.getByRole("textbox", { name: "Speed value" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Start here" })).not.toBeInTheDocument();
    });

    it("arms crop, mask, and color overlays only while their tools are active", () => {
      const edit = makeEdit();
      renderPanel(edit);

      expect(edit.setCropActive).toHaveBeenLastCalledWith(false);
      expect(edit.setMaskActive).toHaveBeenLastCalledWith(false);

      fireEvent.click(tool("Crop"));
      expect(edit.setCropActive).toHaveBeenLastCalledWith(true);

      fireEvent.click(tool("Masks"));
      expect(edit.setMaskActive).toHaveBeenLastCalledWith(true);
      expect(edit.setCropActive).toHaveBeenLastCalledWith(false);

      fireEvent.click(tool("Color"));
      expect(edit.adjust.setActive).toHaveBeenLastCalledWith(true);
      expect(edit.setMaskActive).toHaveBeenLastCalledWith(false);
    });

    it.each([
      ["Trim", { trimEnd: 8 }],
      ["Crop", { crop: { x: 0, y: 0, width: 0.5, height: 1 } }],
      ["Speed", { speed: 2 }],
      ["Crop", { scale: 0.5 }],
      ["Masks", { masks: [newMaskDraft("blur", 0.12, 0)] }],
      ["Color", { adjust: { ...RESTING_ADJUST, definition: 0.4 } }],
      ["Effects", { effect: { preset: "glacier" as const, strength: 1 } }],
    ])("marks %s when it holds a value", (label, overrides) => {
      renderPanel(makeEdit({ draft: { ...emptyDraft(12), ...overrides } }));
      expect(screen.getByRole("tab", { name: `${label}, changed` })).toBeInTheDocument();
    });
  });

  describe("output readout and change chips", () => {
    it("reports source and output dimensions, duration, and removable mask chip", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({
        outputWidth: 960,
        outputHeight: 540,
        outputSeconds: 4,
        draft: { ...emptyDraft(12), masks: [newMaskDraft("blur", 0.12, 0)] },
      });
      renderPanel(edit);

      expect(screen.getByText("1920 × 1080")).toBeInTheDocument();
      expect(screen.getByText("960 × 540")).toBeInTheDocument();
      expect(screen.getByText("4.00 s")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "1 mask" })).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Remove 1 mask" }));
      expect(edit.clearMasks).toHaveBeenCalled();
    });

    it("says the timeline is still loading before metadata lands", () => {
      renderPanel(makeEdit({ ready: false }));
      expect(screen.getByText("The timeline loads with the video.")).toBeInTheDocument();
    });
  });

  describe("controls", () => {
    it("takes in/out points from the playhead and trims via length presets", () => {
      const edit = makeEdit({ duration: 8, draft: { ...emptyDraft(8), trimStart: 1, trimEnd: 5 } });
      renderPanel(edit);

      fireEvent.click(screen.getByRole("button", { name: "Start here" }));
      fireEvent.click(screen.getByRole("button", { name: "End here" }));
      expect(edit.setTrimStartAtPlayhead).toHaveBeenCalled();
      expect(edit.setTrimEndAtPlayhead).toHaveBeenCalled();

      expect(screen.getByRole("button", { name: "4 s" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "7 s" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "9 s" })).toBeDisabled();

      fireEvent.click(screen.getByRole("button", { name: "5 s" }));
      expect(edit.setTrimLength).toHaveBeenCalledWith(5);
      expect(screen.getByText("This clip is 8.00 s long.")).toBeInTheDocument();
    });

    it("explains disabled length presets on short or sped-up clips and hides the hint when all fit", () => {
      const shortView = render(
        <VideoEditPanel
          edit={makeEdit({
            duration: 1.63,
            outputSeconds: 1.63,
            draft: emptyDraft(1.63),
          })}
          busy={false}
          onRevertRequested={vi.fn<() => void>()}
        />,
      );
      expect(screen.getByRole("button", { name: "3 s" })).toBeDisabled();
      expect(screen.getByText("This clip is 1.63 s long.")).toBeInTheDocument();
      shortView.unmount();

      const spedUpView = render(
        <VideoEditPanel
          edit={makeEdit({
            duration: 6,
            outputSeconds: 3,
            draft: { ...emptyDraft(6), speed: 2 },
          })}
          busy={false}
          onRevertRequested={vi.fn<() => void>()}
        />,
      );
      expect(screen.getByRole("button", { name: "3 s" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "4 s" })).toBeDisabled();
      expect(screen.getByText("At 2× speed, this clip is 3.00 s long.")).toBeInTheDocument();
      spedUpView.unmount();

      renderPanel(makeEdit({ duration: 12 }));
      expect(screen.getByRole("button", { name: "9 s" })).toBeEnabled();
      expect(screen.queryByText(/This clip is .* long\./)).not.toBeInTheDocument();
    });

    it("sets speed from its value or slider, and sets Frame rate", async () => {
      const user = userEvent.setup();
      const edit = makeEdit();
      renderPanel(edit);

      fireEvent.click(tool("Speed"));
      const field = screen.getByRole("textbox", { name: "Speed value" });
      await user.clear(field);
      await user.type(field, "1.37{Enter}");
      expect(edit.setSpeed).toHaveBeenLastCalledWith(1.37);

      const rates = within(screen.getByRole("radiogroup", { name: "Frame rate" }));
      expect(rates.getAllByRole("radio").map(optionText)).toEqual(["Keep", "16", "24", "25", "30"]);
      fireEvent.click(rates.getByRole("radio", { name: "16" }));
      expect(edit.setFrameRate).toHaveBeenCalledWith(16);
    });

    it("counts saved frames at the chosen frame rate and shows the fps chip", () => {
      renderPanel(makeEdit({ draft: { ...emptyDraft(12), frameRate: 16 }, outputSeconds: 5 }));

      fireEvent.click(tool("Speed, changed"));

      expect(screen.getByText(/Saves 80 frames at 16 fps/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "16 fps" })).toBeInTheDocument();
    });

    it("sizes crops in even pixels and updates output dimensions", async () => {
      const user = userEvent.setup();
      const draft = { ...emptyDraft(12), crop: { x: 0, y: 0, width: 0.5003, height: 1 } };
      const edit = makeEdit({ draft, aspectId: "free", aspectRatio: null });
      renderPanel(edit);

      fireEvent.click(tool("Crop"));
      const cropW = screen.getByRole("textbox", { name: "Crop width" });
      expect(cropW).toHaveValue("960");

      await user.clear(cropW);
      await user.type(cropW, "641{Enter}");
      expect(vi.mocked(edit.setCrop).mock.lastCall?.[0].width).toBeCloseTo(642 / 1920, 5);

      const outH = screen.getByRole("textbox", { name: "Output height" });
      await user.clear(outH);
      await user.type(outH, "540{Enter}");
      expect(edit.setScale).toHaveBeenLastCalledWith(0.5);
    });

    it("adjusts volume via slider and mutes via the Mute switch", async () => {
      const user = userEvent.setup();
      const edit = makeEdit();
      renderPanel(edit);

      fireEvent.click(tool("Audio"));
      fireEvent.change(screen.getByRole("slider", { name: "Volume" }), {
        target: { value: "150" },
      });
      expect(edit.setVolume).toHaveBeenCalledWith(1.5);

      await user.click(screen.getByRole("switch", { name: /Mute/ }));
      expect(edit.setVolume).toHaveBeenCalledWith(0);
    });

    it("edits fades, level, EQ, noise reduction in Audio and pitch in Speed", () => {
      const edit = makeEdit({
        draft: {
          ...emptyDraft(12),
          fadeIn: 0.5,
          level: "normalize",
          pitch: 3,
          audioEffects: {
            low_cut: 80,
            high_cut: 0,
            bass: 4,
            mid: 0,
            treble: 0,
            noise_reduction: 0.4,
          },
        },
      });
      renderPanel(edit);

      expect(screen.getByRole("tab", { name: "Audio, changed" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Speed, changed" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Normalized" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Fades" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "EQ" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Noise 40%" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Pitch +3" })).toBeInTheDocument();

      fireEvent.click(tool("Audio"));
      fireEvent.change(screen.getByRole("slider", { name: "Fade in" }), {
        target: { value: "1.2" },
      });
      expect(edit.setFadeIn).toHaveBeenCalledWith(1.2);

      fireEvent.change(screen.getByRole("slider", { name: "Bass" }), {
        target: { value: "6" },
      });
      expect(edit.setAudioEffects).toHaveBeenCalledWith({ bass: 6 });

      fireEvent.change(screen.getByRole("slider", { name: "Noise reduction" }), {
        target: { value: "60" },
      });
      expect(edit.setAudioEffects).toHaveBeenCalledWith({ noise_reduction: 0.6 });

      fireEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: "Reset" }));
      expect(edit.resetEq).toHaveBeenCalled();

      fireEvent.click(tool("Speed"));
      fireEvent.change(screen.getByRole("slider", { name: "Pitch" }), {
        target: { value: "-2" },
      });
      expect(edit.setPitch).toHaveBeenCalledWith(-2);
    });

    it("disables the Audio tab and preview mute for silent videos and falls back to Trim", () => {
      const sounding = makeEdit({ hasAudio: true });
      const { rerender } = render(
        <VideoEditPanel
          edit={sounding}
          busy={false}
          onRevertRequested={vi.fn<() => void>()}
          stage={<div data-testid="stage" />}
        />,
      );

      fireEvent.click(tool("Audio"));
      expect(tool("Audio")).toHaveAttribute("aria-selected", "true");

      rerender(
        <VideoEditPanel
          edit={makeEdit({ hasAudio: false })}
          busy={false}
          onRevertRequested={vi.fn<() => void>()}
          stage={<div data-testid="stage" />}
        />,
      );

      expect(screen.getByRole("button", { name: "No audio track" })).toBeDisabled();
      expect(tool("Audio")).toBeDisabled();
      expect(tool("Trim")).toHaveAttribute("aria-selected", "true");

      fireEvent.click(tool("Audio"));
      fireEvent.keyDown(window, { key: "7" });
      expect(tool("Trim")).toHaveAttribute("aria-selected", "true");
      expect(screen.queryByRole("slider", { name: "Volume" })).not.toBeInTheDocument();

      fireEvent.click(tool("Speed"));
      expect(screen.queryByRole("slider", { name: "Pitch" })).not.toBeInTheDocument();
    });

    it("steps frames from the stage control bar", async () => {
      const user = userEvent.setup();
      const edit = makeEdit({ playheadTime: 1, frameDuration: 1 / 24 });
      renderPanel(edit, { stage: <div data-testid="video-stage" /> });

      // To the middle of a frame, where a seek cannot land on its neighbour.
      await user.click(screen.getByRole("button", { name: "Next frame" }));
      expect(vi.mocked(edit.seekTo).mock.lastCall?.[0]).toBeCloseTo(25.5 / 24, 5);

      await user.click(screen.getByRole("button", { name: "Previous frame" }));
      expect(vi.mocked(edit.seekTo).mock.lastCall?.[0]).toBeCloseTo(23.5 / 24, 5);
    });

    it("steps from the frame on screen, not from where playback started", async () => {
      const user = userEvent.setup();
      const video = document.createElement("video");
      video.currentTime = 5;
      const edit = makeEdit({
        playheadTime: 1,
        frameDuration: 1 / 24,
        playing: true,
        activeMediaRef: { current: video },
      });
      renderPanel(edit, { stage: <div data-testid="video-stage" /> });

      await user.click(screen.getByRole("button", { name: "Next frame" }));

      expect(edit.togglePlay).toHaveBeenCalledOnce();
      expect(vi.mocked(edit.seekTo).mock.lastCall?.[0]).toBeCloseTo(121.5 / 24, 5);
    });

    it("counts the time along while the clip plays", async () => {
      const video = document.createElement("video");
      const edit = makeEdit({
        frameDuration: 1 / 24,
        playing: true,
        activeMediaRef: { current: video },
      });
      const { container } = render(
        <VideoEditPanel
          edit={edit}
          busy={false}
          onRevertRequested={vi.fn<() => void>()}
          stage={<div />}
        />,
      );
      const time = container.querySelector(".editor__time");
      expect(time).toHaveTextContent("0.00 s");

      video.currentTime = 2.5;

      await waitFor(() => expect(time).toHaveTextContent("2.50 s"));
    });

    it("reads the first frame as the start although the playhead rests inside it", () => {
      const edit = makeEdit({ playheadTime: 1 / 48, frameDuration: 1 / 24 });
      const { container } = render(
        <VideoEditPanel
          edit={edit}
          busy={false}
          onRevertRequested={vi.fn<() => void>()}
          stage={<div />}
        />,
      );
      expect(container.querySelector(".editor__time")).toHaveTextContent("0.00 s");
    });
  });

  describe("actions", () => {
    it("counts the render down as a percentage with Cancel and locks when busy", () => {
      const edit = makeEdit({ applying: true, progress: 0.4 });
      renderPanel(edit);

      const readout = screen.getByRole("progressbar", { name: "Rendering" });
      expect(readout).toHaveAttribute("aria-valuenow", "40");
      expect(readout).toHaveTextContent("40%");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(edit.cancel).toHaveBeenCalled();

      renderPanel(makeEdit({ dirty: true }), { busy: true });
      expect(screen.getAllByRole("tab", { name: /^Speed/ }).at(-1)).toBeDisabled();
      expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    });
  });
});
