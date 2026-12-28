import { createRef, useState, type ComponentProps } from "react";
import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { WHOLE_SOURCE, type SourceTransport } from "@/workspaces/timeline/lib/sourceMonitor";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { SourceMonitor } from "./SourceMonitor";

type MonitorProps = ComponentProps<typeof SourceMonitor>;

const VIDEO = makeItem("clip.mp4", { file: { media_type: "video", duration: 4 } });

/** Holds the marked part as the editor does. */
function Harness({ range: start, onRange, ...props }: MonitorProps) {
  const [range, setRange] = useState(start);
  return (
    <SourceMonitor
      {...props}
      range={range}
      onRange={(next) => {
        onRange(next);
        setRange(next);
      }}
    />
  );
}

/** jsdom keeps no media clock; this gives the element one that can be read and moved. */
function mediaClock(element: HTMLMediaElement, seconds: number) {
  let time = seconds;
  Object.defineProperty(element, "currentTime", {
    configurable: true,
    get: () => time,
    set: (value: number) => {
      time = value;
    },
  });
}

function renderSource(overrides: Partial<MonitorProps> = {}) {
  const props = {
    onRange: vi.fn<MonitorProps["onRange"]>(),
    onAdd: vi.fn<MonitorProps["onAdd"]>(),
    onInsert: vi.fn<MonitorProps["onInsert"]>(),
    onReplace: vi.fn<MonitorProps["onReplace"]>(),
    transportRef: createRef<SourceTransport | null>(),
  };
  const { container } = renderWithProviders(
    <Harness
      item={VIDEO}
      range={WHOLE_SOURCE}
      replaceLabel={null}
      frameRate={30}
      {...props}
      {...overrides}
    />,
  );
  const video = container.querySelector("video") as HTMLVideoElement;
  return { ...props, container, video, user: userEvent.setup() };
}

const button = (name: string) => screen.getByRole("button", { name });

describe("SourceMonitor", () => {
  beforeEach(() => {
    installMockBackend();
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("marks in and out, says how long the part is, and adds it", async () => {
    const { user, video, onRange, onAdd, onInsert } = renderSource();
    expect(button("Use the whole file")).toBeDisabled();

    mediaClock(video, 1);
    await user.click(button("Mark in"));
    expect(onRange).toHaveBeenLastCalledWith({ start: 1, end: null });
    mediaClock(video, 3);
    await user.click(button("Mark out"));
    expect(onRange).toHaveBeenLastCalledWith({ start: 1, end: 3 });
    expect(screen.getByText("2.00 s")).toBeInTheDocument();

    await user.click(button("Add"));
    await user.click(button("Insert"));
    expect(onAdd).toHaveBeenCalled();
    expect(onInsert).toHaveBeenCalled();
    await user.click(button("Use the whole file"));
    expect(onRange).toHaveBeenLastCalledWith(WHOLE_SOURCE);
  });

  it("drags and steps the ends of the part, which never pass each other", () => {
    const { onRange } = renderSource({ range: { start: 1, end: 3 } });
    const end = (name: RegExp) => screen.getByRole("slider", { name });

    fireEvent.keyDown(end(/^Start of the part/), { key: "ArrowRight" });
    expect(onRange.mock.lastCall?.[0].start).toBeCloseTo(1 + 1 / 30);
    fireEvent.keyDown(end(/^End of the part/), { key: "ArrowLeft", shiftKey: true });
    const { start, end: out } = onRange.mock.lastCall![0];
    expect(out).toBeLessThan(3);
    expect(out).toBeGreaterThan(start);
  });

  it("lets the editor's keys drive it through its transport", async () => {
    const { user, video, onRange, transportRef } = renderSource();
    mediaClock(video, 0);

    await user.click(button("Play source"));
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    fireEvent.play(video);
    expect(button("Pause source")).toBeInTheDocument();
    fireEvent.pause(video);

    act(() => transportRef.current?.step(30));
    expect(video.currentTime).toBeCloseTo(1);
    act(() => transportRef.current?.seekToEdge("end"));
    expect(video.currentTime).toBe(4);
    act(() => transportRef.current?.markIn());
    expect(onRange).toHaveBeenLastCalledWith({ start: 4, end: null });
  });

  it("puts itself in a clip's place in one of two ways, once a clip is chosen", async () => {
    const waiting = renderSource();
    expect(button("Replace")).toBeDisabled();
    waiting.container.remove();

    const { user, onReplace } = renderSource({ replaceLabel: "beach.mp4" });
    await user.click(button("Replace"));
    await user.click(screen.getByRole("menuitem", { name: /^Fill the clip exactly/ }));
    expect(onReplace).toHaveBeenCalledWith("fit-to-fill");
  });

  it("draws a sound's wave, and shows a still without anything to play", () => {
    const sound = renderSource({
      item: makeItem("tone.wav", { file: { media_type: "audio", duration: 2 } }),
    });
    expect(sound.container.querySelector(".video-editor__source-waveform")).not.toBeNull();
    expect(screen.getByRole("slider", { name: "Source position" })).toBeInTheDocument();
    sound.container.remove();

    renderSource({ item: makeItem("still.png") });
    expect(screen.getByText("Still picture")).toBeInTheDocument();
    expect(screen.queryByRole("slider", { name: "Source position" })).not.toBeInTheDocument();
  });
});
