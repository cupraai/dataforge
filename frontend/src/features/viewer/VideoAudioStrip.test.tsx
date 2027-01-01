import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { MediaAudioInfoState } from "@/entities/asset/model/useMediaAudioInfo";
import { makeItem } from "@/test/galleryItemDialog";
import { VideoAudioStrip } from "./VideoAudioStrip";

function makeVideoElement(duration = 10) {
  const listeners = new Map<string, Set<() => void>>();
  let currentTime = 0;
  const video = {
    duration,
    paused: true,
    get currentTime() {
      return currentTime;
    },
    set currentTime(value: number) {
      currentTime = value;
    },
    addEventListener(type: string, fn: () => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
  } as unknown as HTMLVideoElement;

  const fire = (type: string) => {
    for (const fn of listeners.get(type) ?? []) fn();
  };

  return { video, fire };
}

beforeEach(() => {
  const captured = new Set<Element>();
  Element.prototype.setPointerCapture = vi.fn<(pointerId: number) => void>(function (
    this: Element,
  ) {
    captured.add(this);
  });
  Element.prototype.hasPointerCapture = vi.fn<(pointerId: number) => boolean>(function (
    this: Element,
  ) {
    return captured.has(this);
  });
});

describe("VideoAudioStrip", () => {
  it("renders a waveform scrubber when a video has audio and hides when silent", () => {
    const item = makeItem("clip.mp4", {
      file: { media_type: "video", duration: 10, has_audio: true },
    });
    const { video } = makeVideoElement(10);
    const readyAudio: MediaAudioInfoState = {
      status: "ready",
      info: {
        path: item.file.path,
        has_audio: true,
        codec: "aac",
        channels: "stereo",
        sample_rate: 48000,
        kbps: 192,
        duration: 10,
      },
    };

    const { container, rerender } = render(
      <VideoAudioStrip
        item={item}
        videoRef={{ current: video }}
        audioInfo={readyAudio}
        variant="inspector"
      />,
    );

    const slider = screen.getByRole("slider", { name: "Audio track position" });
    expect(slider).toHaveAttribute("aria-valuemax", "10");
    expect(container.querySelector(".video-audio-strip__waveform")).toBeInTheDocument();

    rerender(
      <VideoAudioStrip
        item={makeItem("silent.mp4", {
          file: { media_type: "video", duration: 10, has_audio: false },
        })}
        videoRef={{ current: video }}
        audioInfo={{
          status: "ready",
          info: { path: item.file.path, has_audio: false, duration: 10 },
        }}
        variant="inspector"
      />,
    );

    expect(screen.queryByRole("slider", { name: "Audio track position" })).not.toBeInTheDocument();
  });

  it("seeks the video on pointer drag and keyboard navigation", () => {
    const item = makeItem("clip.mp4", {
      file: { media_type: "video", duration: 10, has_audio: true },
    });
    const { video, fire } = makeVideoElement(10);

    render(
      <VideoAudioStrip
        item={item}
        videoRef={{ current: video }}
        audioInfo={{
          status: "ready",
          info: { path: item.file.path, has_audio: true, duration: 10 },
        }}
        variant="focus"
      />,
    );

    const slider = screen.getByRole("slider", { name: "Audio track position" });
    slider.getBoundingClientRect = () =>
      ({ left: 0, width: 200, right: 200, top: 0, bottom: 40, height: 40, x: 0, y: 0 }) as DOMRect;

    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 50 });
    expect(video.currentTime).toBeCloseTo(2.5, 2);

    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 100 });
    expect(video.currentTime).toBeCloseTo(5, 2);

    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(video.currentTime).toBeCloseTo(6, 2);

    fireEvent.keyDown(slider, { key: "ArrowLeft", shiftKey: true });
    expect(video.currentTime).toBeCloseTo(1, 2);

    fireEvent.keyDown(slider, { key: "End" });
    expect(video.currentTime).toBeCloseTo(10, 2);

    fireEvent.keyDown(slider, { key: "Home" });
    expect(video.currentTime).toBeCloseTo(0, 2);

    video.currentTime = 4;
    act(() => fire("seeked"));
    expect(slider).toHaveAttribute("aria-valuenow", "4");
  });
});
