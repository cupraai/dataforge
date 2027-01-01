import { StrictMode, type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  applyVideoEdit,
  fetchVideoAutoAdjust,
  fetchVideoEditState,
  measureVideoLoudness,
} from "@/features/editing/video/api/videoEdit";
import { RESTING_EFFECTS } from "@/entities/edit/audioEffects";
import type * as audioProxyApi from "@/entities/edit/audioProxy";
import { prepareAudioProxy } from "@/entities/edit/audioProxy";
import { useVideoEdit, type UseVideoEditOptions } from "./useVideoEdit";
import { AppProviders } from "@/test/AppProviders";
import { makeItem } from "@/test/galleryItemDialog";
import { HOME_PATH } from "@/test/fixtures";
import type { VideoEditResponse, VideoEditStateResponse } from "@/shared/types";
import { RESTING_ADJUST } from "@/entities/edit/colorAdjust";
import type { cancelVideoEdit, revertVideoEdit } from "@/features/editing/video/api/videoEdit";
import { installMockBackend } from "@/test/mockBackend";

vi.mock("@/features/editing/video/api/videoEdit", () => ({
  videoOriginalUrl: (path: string) => `/api/media?path=${path}&original=1`,
  fetchVideoEditState: vi.fn<typeof fetchVideoEditState>(),
  fetchVideoAutoAdjust: vi.fn<typeof fetchVideoAutoAdjust>(),
  measureVideoLoudness: vi.fn<typeof measureVideoLoudness>(),
  applyVideoEdit: vi.fn<typeof applyVideoEdit>(),
  cancelVideoEdit: vi.fn<typeof cancelVideoEdit>(),
  revertVideoEdit: vi.fn<typeof revertVideoEdit>(),
}));

const RESTING_AUDIO_SPEC = {
  fade_in: 0,
  fade_out: 0,
  fade_curve: "equal_power" as const,
  level: "unchanged" as const,
  pitch: 0,
  audio_effects: { ...RESTING_EFFECTS },
};

vi.mock("@/entities/edit/audioProxy", async (importOriginal) => {
  const actual = await importOriginal<typeof audioProxyApi>();
  return {
    ...actual,
    prepareAudioProxy: vi.fn<typeof prepareAudioProxy>(),
  };
});

const fetchStateMock = vi.mocked(fetchVideoEditState);
const applyMock = vi.mocked(applyVideoEdit);
const autoMock = vi.mocked(fetchVideoAutoAdjust);
const loudnessMock = vi.mocked(measureVideoLoudness);
const proxyMock = vi.mocked(prepareAudioProxy);

const CLIP = `${HOME_PATH}\\clip.mp4`;

const EDITED: VideoEditResponse = {
  path: CLIP,
  size: 4096,
  modified_at: "2026-03-15T15:00:00.000Z",
  width: 1920,
  height: 1080,
  has_backup: true,
  replaced_externally: false,
};

function wrapper({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <AppProviders>{children}</AppProviders>
    </StrictMode>
  );
}

function videoMetaFields(duration: number) {
  return {
    duration,
    videoWidth: 1920,
    videoHeight: 1080,
    pause() {},
    currentTime: 0,
    muted: true,
  };
}

function videoMeta(duration: number): HTMLVideoElement {
  return videoMetaFields(duration) as HTMLVideoElement;
}

/** Enough of an element for the seeks: the metadata stub has no listeners to attach to. */
function fakeVideo() {
  const listeners = new Map<string, () => void>();
  const video = {
    ...videoMetaFields(0),
    paused: true,
    volume: 1,
    transcode: false,
    playbackRate: 1,
    addEventListener(type: string, handler: () => void) {
      listeners.set(type, handler);
    },
    removeEventListener(type: string) {
      listeners.delete(type);
    },
  } as unknown as HTMLVideoElement;

  return { video, fire: (type: string) => listeners.get(type)?.() };
}

function renderEdit(overrides: Partial<UseVideoEditOptions> = {}) {
  const setEditMode = vi.fn<(editMode: boolean) => void>();
  const initial: UseVideoEditOptions = {
    item: makeItem("clip.mp4", { file: { media_type: "video" } }),
    videoRef: { current: null },
    editMode: true,
    setEditMode,
    ...overrides,
  };

  const view = renderHook((props: UseVideoEditOptions) => useVideoEdit(props), {
    wrapper,
    initialProps: initial,
  });

  return { ...view, setEditMode, initial };
}

beforeEach(() => {
  fetchStateMock.mockReset().mockResolvedValue({
    path: CLIP,
    has_backup: false,
    has_audio: true,
    spec: null,
  } satisfies VideoEditStateResponse);
  applyMock.mockReset().mockResolvedValue(EDITED);
  loudnessMock.mockReset().mockResolvedValue({ integrated_lufs: -18 });
  proxyMock.mockReset().mockResolvedValue(undefined);
});

beforeEach(() => {
  installMockBackend();
});

describe("useVideoEdit", () => {
  it("waits for the saved edit before it can apply over it", async () => {
    let answer!: (state: VideoEditStateResponse) => void;
    fetchStateMock.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { result } = renderEdit();

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12));
    });
    expect(result.current.ready).toBe(false);
    act(() => result.current.setTrimStart(1));
    act(() => result.current.apply());
    expect(vi.mocked(applyVideoEdit)).not.toHaveBeenCalled();

    await act(async () => answer({ path: CLIP, has_backup: true, spec: null }));
    expect(result.current.ready).toBe(true);
  });

  it("keeps an in-progress draft when duration updates after the first real value", async () => {
    const { result } = renderEdit();

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12));
    });
    await waitFor(() => expect(result.current.ready).toBe(true));

    act(() => {
      result.current.setTrimStart(2);
      result.current.setTrimEnd(8);
    });

    const fetches = fetchStateMock.mock.calls.length;

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12.04));
    });

    expect(result.current.draft.trimStart).toBe(2);
    expect(result.current.draft.trimEnd).toBe(8);
    expect(fetchStateMock.mock.calls.length).toBe(fetches);
  });

  it("keeps a full-length end at the end when a later duration is longer", async () => {
    const { result } = renderEdit();

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(4.678304));
    });
    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() => expect(fetchStateMock).toHaveBeenCalled());

    // A stream starting after zero: the browser extends the duration once it reads the last frame.
    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(4.761637));
    });

    expect(result.current.draft.trimEnd).toBe(4.761637);
    expect(result.current.dirty).toBe(false);
  });

  it("re-opens on the blur regions stored beside the file", async () => {
    fetchStateMock.mockResolvedValue({
      path: CLIP,
      has_backup: true,
      spec: {
        masks: [{ x: 0.1, y: 0.1, width: 0.3, height: 0.3, mode: "pixelate", strength: 0.065 }],
        trim_start: 0,
        trim_end: null,
        crop: null,
        speed: 1,
        scale: 1,
        volume: 1,
        ...RESTING_AUDIO_SPEC,
        transcode: false,
        adjust: { ...RESTING_ADJUST },
      },
    });
    const { result } = renderEdit();

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12));
    });

    await waitFor(() => expect(result.current.draft.masks).toHaveLength(1));
    expect(result.current.draft.masks[0]).toMatchObject({ mode: "pixelate", strength: 0.065 });
    expect(result.current.dirty).toBe(false);
  });

  it("moves the draft volume, and re-opens on a stored one", async () => {
    fetchStateMock.mockResolvedValue({
      path: CLIP,
      has_backup: true,
      spec: {
        masks: [],
        trim_start: 0,
        trim_end: null,
        crop: null,
        speed: 1,
        scale: 1,
        volume: 0,
        ...RESTING_AUDIO_SPEC,
        transcode: false,
        adjust: { ...RESTING_ADJUST },
      },
    });
    const { result } = renderEdit();

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12));
    });

    await waitFor(() => expect(result.current.draft.volume).toBe(0));
    expect(result.current.dirty).toBe(false);

    act(() => result.current.setVolume(1.5));
    expect(result.current.draft.volume).toBe(1.5);
    expect(result.current.dirty).toBe(true);
  });

  it("moves and restores the adjust tools", async () => {
    fetchStateMock.mockResolvedValue({
      path: CLIP,
      has_backup: true,
      spec: {
        masks: [],
        trim_start: 0,
        trim_end: null,
        crop: null,
        speed: 1,
        scale: 1,
        volume: 1,
        ...RESTING_AUDIO_SPEC,
        transcode: false,
        adjust: { ...RESTING_ADJUST, warmth: 0.4, hue: 30 },
      },
    });
    const { result } = renderEdit();

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12));
    });

    await waitFor(() => expect(result.current.draft.adjust.warmth).toBe(0.4));
    expect(result.current.draft.adjust.hue).toBe(30);

    act(() => result.current.adjust.set("noise_reduction", 0.6));
    expect(result.current.draft.adjust).toMatchObject({ noise_reduction: 0.6, warmth: 0.4 });

    act(() => result.current.adjust.reset());
    expect(result.current.draft.adjust).toEqual(RESTING_ADJUST);
  });

  it("sets an effect, includes it in apply, seeds it on reopen, and clears it cleanly", async () => {
    const effect = { preset: "cinema", strength: 0.7 } as const;
    const { result } = renderEdit();

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12));
    });
    await waitFor(() => expect(result.current.ready).toBe(true));

    act(() => result.current.setEffect(effect));
    expect(result.current.draft.effect).toEqual(effect);
    expect(result.current.dirty).toBe(true);

    await act(async () => result.current.apply());
    await waitFor(() => expect(applyMock).toHaveBeenCalled());
    expect(applyMock.mock.calls[0][1]).toMatchObject({ effect });

    fetchStateMock.mockResolvedValue({
      path: CLIP,
      has_backup: true,
      spec: {
        masks: [],
        trim_start: 0,
        trim_end: null,
        crop: null,
        speed: 1,
        scale: 1,
        volume: 1,
        ...RESTING_AUDIO_SPEC,
        transcode: false,
        adjust: { ...RESTING_ADJUST, shadows: 0.2 },
        effect,
      },
    });
    const reopened = renderEdit();
    await act(async () => {
      reopened.result.current.handleLoadedMetadata(videoMeta(12));
    });

    await waitFor(() => expect(reopened.result.current.draft.effect).toEqual(effect));
    expect(reopened.result.current.draft.adjust.shadows).toBe(0.2);
    expect(reopened.result.current.dirty).toBe(false);

    act(() => reopened.result.current.setEffect(null));
    expect(reopened.result.current.draft.effect).toBeNull();
    expect(reopened.result.current.draft.adjust.shadows).toBe(0.2);
    expect(reopened.result.current.dirty).toBe(true);
  });

  it("asks the wand about the kept range of the clip", async () => {
    autoMock.mockResolvedValue({ suggestion: { ...RESTING_ADJUST, exposure: 0.2 } });
    const { result } = renderEdit();
    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12));
    });
    act(() => result.current.setTrimStart(2));

    await act(async () => result.current.adjust.activateAuto());

    expect(autoMock).toHaveBeenCalledWith(CLIP, expect.objectContaining({ trim_start: 2 }));
    expect(result.current.draft.adjust.exposure).toBeCloseTo(0.2);
  });

  it("still seeds once Infinity becomes a real duration", async () => {
    fetchStateMock.mockResolvedValue({
      path: CLIP,
      has_backup: true,
      spec: {
        masks: [],
        trim_start: 3,
        trim_end: 9,
        crop: null,
        speed: 1,
        scale: 1,
        volume: 1,
        ...RESTING_AUDIO_SPEC,
        transcode: false,
        adjust: { ...RESTING_ADJUST },
      },
    });
    const { result } = renderEdit();

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(Number.POSITIVE_INFINITY));
    });
    expect(result.current.ready).toBe(false);

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12));
    });

    await waitFor(() => expect(result.current.draft.trimStart).toBe(3));
    expect(result.current.draft.trimEnd).toBe(9);
  });
  it("ignores the edited file's duration when edit mode opens on the original", async () => {
    // Browsing plays the already-shortened file; editing swaps in the untouched original.
    const { result, rerender, initial } = renderEdit({ editMode: false });

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(6));
    });

    rerender({ ...initial, editMode: true });

    await act(async () => {
      result.current.handleLoadedMetadata(videoMeta(12));
    });

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.duration).toBe(12);
    expect(result.current.draft.trimEnd).toBe(12);
  });

  describe("on the probed frame grid", () => {
    // 25fps: a frame is 40ms, so every boundary misses the 30fps fallback.
    const FRAME = 1 / 25;

    async function renderOnGrid() {
      fetchStateMock.mockResolvedValue({
        path: CLIP,
        has_backup: false,
        frame_rate: 25,
        has_audio: true,
        spec: null,
      } satisfies VideoEditStateResponse);
      const { video, fire } = fakeVideo();
      const view = renderEdit({ videoRef: { current: video } });

      await act(async () => {
        view.result.current.handleLoadedMetadata(videoMeta(12));
      });
      await waitFor(() => expect(view.result.current.frameDuration).toBeCloseTo(FRAME));

      return { result: view.result, video, fire };
    }

    it("parks the playhead inside the frame each handle keeps", async () => {
      const { result, video } = await renderOnGrid();

      act(() => result.current.setTrimEnd(7.99));

      // The handle marks the boundary past the last kept frame; the picture is that frame.
      expect(result.current.draft.trimEnd).toBeCloseTo(8);
      expect(video.currentTime).toBeCloseTo(8 - FRAME / 2);

      act(() => result.current.setTrimStart(2.03));

      expect(result.current.draft.trimStart).toBeCloseTo(2.04);
      expect(video.currentTime).toBeCloseTo(2.04 + FRAME / 2);
    });

    it("does not read the parked out point as a finished lap", async () => {
      const { result, video, fire } = await renderOnGrid();

      act(() => result.current.setTrimEnd(8));
      // Seeking fires timeupdate as well; looping here throws the preview back to the in point.
      act(() => fire("timeupdate"));
      act(() => fire("seeked"));

      expect(video.currentTime).toBeCloseTo(8 - FRAME / 2);
      expect(result.current.playheadTime).toBeCloseTo(8 - FRAME / 2);
    });

    it("makes the frame on screen the last one kept when the out point is set", async () => {
      const { result, video } = await renderOnGrid();
      // Inside frame 130, which runs 5.20 to 5.24.
      video.currentTime = 5.21;

      act(() => result.current.setTrimEndAtPlayhead());

      expect(result.current.draft.trimEnd).toBeCloseTo(5.24);
      expect(video.currentTime).toBeCloseTo(5.22);
    });

    it("trims to a length from the in point and shows its first frame", async () => {
      const { result, video } = await renderOnGrid();
      act(() => result.current.setTrimStart(2.03));

      act(() => result.current.setTrimLength(3));

      expect(result.current.draft.trimStart).toBeCloseTo(2.04);
      expect(result.current.draft.trimEnd).toBeCloseTo(5.04);
      expect(video.currentTime).toBeCloseTo(2.04 + FRAME / 2);
    });

    it("keeps a pinned Long side target on exact even dimensions across crop changes", async () => {
      const { result } = await renderOnGrid();

      act(() => result.current.setLongSide?.(1024));
      expect(result.current.outputWidth).toBe(1024);
      expect(result.current.outputHeight).toBe(576);
      expect(result.current.sizeIntent).toEqual({ kind: "long", pixels: 1024 });

      act(() => result.current.selectAspect("1:1"));
      expect(result.current.outputWidth).toBe(1024);
      expect(result.current.outputHeight).toBe(1024);
    });

    it("tracks hasAudio, clamps fades on trim, and prepares loudness and audio proxies", async () => {
      const { result } = await renderOnGrid();

      expect(result.current.hasAudio).toBe(true);

      act(() => {
        result.current.setFadeIn(3);
        result.current.setFadeOut(3);
      });
      act(() => result.current.setTrimEnd(4));
      expect(result.current.draft.fadeIn).toBe(3);
      expect(result.current.draft.fadeOut).toBeCloseTo(1, 5);

      act(() => {
        result.current.setLevel("normalize");
        result.current.setPitch(2);
      });

      await waitFor(() => expect(loudnessMock).toHaveBeenCalled(), { timeout: 2000 });
      await waitFor(() => expect(proxyMock).toHaveBeenCalled(), { timeout: 2000 });
      expect(proxyMock.mock.calls[0][0]).toMatchObject({
        path: CLIP,
        pitch: 2,
        noiseReduction: 0,
        original: true,
      });
    });

    it("makes the frame on screen the first one kept when the in point is set", async () => {
      const { result, video } = await renderOnGrid();
      video.currentTime = 5.21;

      act(() => result.current.setTrimStartAtPlayhead());

      expect(result.current.draft.trimStart).toBeCloseTo(5.2);
      expect(video.currentTime).toBeCloseTo(5.22);
    });
  });
});
