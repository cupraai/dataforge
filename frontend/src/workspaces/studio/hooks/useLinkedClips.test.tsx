import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { useLinkedClips } from "./useLinkedClips";

function Pair() {
  const { firstRef, secondRef } = useLinkedClips("a b");
  return (
    <>
      <video ref={firstRef} data-testid="first" />
      <video ref={secondRef} data-testid="second" />
    </>
  );
}

/** A clip whose state the test decides; jsdom plays none. */
function clip(id: string, state: { paused?: boolean; ended?: boolean } = {}) {
  const video = screen.getByTestId<HTMLVideoElement>(id);
  const now = { paused: false, ended: false, ...state };
  Object.defineProperty(video, "paused", { configurable: true, get: () => now.paused });
  Object.defineProperty(video, "ended", { configurable: true, get: () => now.ended });
  video.play = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  video.pause = vi.fn<() => void>();
  return video;
}

describe("two clips side by side", () => {
  beforeEach(() => {
    render(<Pair />);
  });

  it("start, stop and jump together", () => {
    const first = clip("first");
    const second = clip("second", { paused: true });

    fireEvent.play(first);
    expect(second.play).toHaveBeenCalledOnce();
    fireEvent.pause(first);
    expect(second.pause).toHaveBeenCalledOnce();
    first.currentTime = 2;
    fireEvent.seeked(first);
    expect(second.currentTime).toBe(2);
  });

  it("begin again only once both are through", () => {
    const first = clip("first", { paused: true, ended: true });
    let second = clip("second");
    second.currentTime = 3;

    fireEvent.pause(first);
    fireEvent.ended(first);
    expect(second.pause).not.toHaveBeenCalled();
    expect(first.play).not.toHaveBeenCalled();

    second = clip("second", { paused: true, ended: true });
    fireEvent.ended(second);
    expect(second.currentTime).toBe(0);
    expect(first.play).toHaveBeenCalledOnce();
    expect(second.play).toHaveBeenCalledOnce();
  });
});
