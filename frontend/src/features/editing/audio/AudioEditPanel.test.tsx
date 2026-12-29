import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { emptyAudioDraft, type AudioEditDraft } from "@/features/editing/audio/audioEdit";
import type { AudioEdit } from "@/features/editing/audio/useAudioEdit";
import { AudioEditPanel } from "./AudioEditPanel";

function makeAudioEdit(overrides: Partial<AudioEdit> = {}): AudioEdit {
  const duration = overrides.duration ?? 12;
  const draft: AudioEditDraft = overrides.draft ?? emptyAudioDraft(duration);
  return {
    editMode: true,
    ready: true,
    applying: false,
    progress: null,
    draft,
    duration,
    hasBackup: false,
    dirty: false,
    activeMediaRef: { current: null },
    playing: false,
    playheadTime: 0,
    playheadRef: { current: null },
    outputSeconds: duration,
    preparingPreview: false,
    previewError: null,
    measuring: false,
    previewLimited: false,
    comparing: false,
    setComparing: vi.fn<(comparing: boolean) => void>(),
    pending: false,
    toggleEditMode: vi.fn<() => void>(),
    exitEditMode: vi.fn<() => void>(),
    setTrimStart: vi.fn<(seconds: number) => void>(),
    setTrimEnd: vi.fn<(seconds: number) => void>(),
    setTrimStartAtPlayhead: vi.fn<() => void>(),
    setTrimEndAtPlayhead: vi.fn<() => void>(),
    setTrimLength: vi.fn<(seconds: number) => void>(),
    resetTrim: vi.fn<() => void>(),
    setFadeIn: vi.fn<(seconds: number) => void>(),
    setFadeOut: vi.fn<(seconds: number) => void>(),
    resetFades: vi.fn<() => void>(),
    setFadeCurve: vi.fn<AudioEdit["setFadeCurve"]>(),
    setVolume: vi.fn<(volume: number) => void>(),
    setLevel: vi.fn<AudioEdit["setLevel"]>(),
    setSpeed: vi.fn<(speed: number) => void>(),
    setPitch: vi.fn<(semitones: number) => void>(),
    setEffects: vi.fn<AudioEdit["setEffects"]>(),
    resetEq: vi.fn<() => void>(),
    seekTo: vi.fn<(seconds: number) => void>(),
    togglePlay: vi.fn<() => void>(),
    resetDraft: vi.fn<() => void>(),
    undoDraft: vi.fn<() => boolean>(),
    redoDraft: vi.fn<() => boolean>(),
    canUndo: false,
    canRedo: false,
    apply: vi.fn<() => void>(),
    cancel: vi.fn<() => void>(),
    revert: vi.fn<() => void>(),
    handleLoadedMetadata: vi.fn<(audio: HTMLAudioElement) => void>(),
    ...overrides,
  };
}

describe("AudioEditPanel", () => {
  it("explains disabled length presets on short audio clips and hides the hint when all fit", () => {
    const shortView = render(
      <AudioEditPanel
        edit={makeAudioEdit({ duration: 1.48 })}
        waveformUrl={undefined}
        busy={false}
        onRevertRequested={vi.fn<() => void>()}
      />,
    );

    expect(screen.getByRole("button", { name: "3 s" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "9 s" })).toBeDisabled();
    expect(screen.getByText("This clip is 1.48 s long.")).toBeInTheDocument();
    shortView.unmount();

    render(
      <AudioEditPanel
        edit={makeAudioEdit({ duration: 12 })}
        waveformUrl={undefined}
        busy={false}
        onRevertRequested={vi.fn<() => void>()}
      />,
    );

    expect(screen.getByRole("button", { name: "3 s" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "9 s" })).toBeEnabled();
    expect(screen.queryByText(/This clip is .* long\./)).not.toBeInTheDocument();
  });
});
