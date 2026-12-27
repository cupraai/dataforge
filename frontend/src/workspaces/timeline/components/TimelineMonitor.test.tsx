import { useState, type ComponentProps } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { MonitorView } from "@/features/videoEditor/hooks/useMonitorView";
import { PreviewEngine } from "@/features/videoEditor/lib/previewEngine";
import { createTimelineView } from "@/features/videoEditor/lib/timelineView";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { makeClip, makeProject } from "@/test/videoProject";
import { TimelineMonitor } from "./TimelineMonitor";

type MonitorProps = ComponentProps<typeof TimelineMonitor>;

const RESTING_VIEW: MonitorView = {
  zoom: "fit",
  scopes: false,
  reference: null,
  repeat: false,
  cropping: false,
  full: false,
};
const project = makeProject();
const [first] = project.clips;

/** Holds the view as the editor does, so its buttons show what they switched. */
function Harness({ view: start, onView, ...props }: MonitorProps) {
  const [view, setView] = useState(start);
  return (
    <TimelineMonitor
      {...props}
      view={view}
      onView={(patch) => {
        onView(patch);
        setView((current) => ({ ...current, ...patch }));
      }}
    />
  );
}

function renderMonitor(overrides: Partial<MonitorProps> = {}) {
  const engine = new PreviewEngine();
  engine.setProject(overrides.project ?? project, new Map());
  const props = {
    onView: vi.fn<MonitorProps["onView"]>(),
    onGuides: vi.fn<MonitorProps["onGuides"]>(),
    onShowSpan: vi.fn<MonitorProps["onShowSpan"]>(),
    onJump: vi.fn<MonitorProps["onJump"]>(),
    onPick: vi.fn<MonitorProps["onPick"]>(),
    onTransform: vi.fn<MonitorProps["onTransform"]>(),
    onTitle: vi.fn<MonitorProps["onTitle"]>(),
    onEdit: vi.fn<MonitorProps["onEdit"]>(),
    onEditText: vi.fn<MonitorProps["onEditText"]>(),
    onError: vi.fn<MonitorProps["onError"]>(),
    renderFrame: vi.fn<MonitorProps["renderFrame"]>(async () => new Blob()),
  };
  const { container } = renderWithProviders(
    <Harness
      engine={engine}
      project={project}
      view={RESTING_VIEW}
      guides={false}
      clip={null}
      handles
      range={null}
      timelineView={createTimelineView()}
      emptyAction={<p>Nothing here yet</p>}
      {...props}
      {...overrides}
    />,
  );
  return { ...props, engine, container, user: userEvent.setup() };
}

const button = (name: string) => screen.getByRole("button", { name });
const drag = (element: Element, from: [number, number], to: [number, number]) => {
  fireEvent.pointerDown(element, { button: 0, clientX: from[0], clientY: from[1] });
  fireEvent.pointerMove(window, { clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(window, { clientX: to[0], clientY: to[1] });
};

describe("TimelineMonitor", () => {
  beforeEach(() => {
    installMockBackend();
    // jsdom lays nothing out, so the room for the picture is given: exactly the project's size.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const whole = this.classList.contains("video-editor__viewport");
      return new DOMRect(0, 0, whole ? 640 : 100, whole ? 360 : 100);
    });
    Element.prototype.setPointerCapture = () => undefined;
  });
  afterEach(() => vi.restoreAllMocks());

  it("steps and jumps the playhead, and plays and pauses", async () => {
    const { user, engine, onJump } = renderMonitor();

    act(() => engine.seek(5));
    await user.click(button("Previous frame"));
    expect(engine.currentTime).toBeCloseTo(5 - 1 / 30);
    act(() => engine.seek(0));
    await user.click(button("Next frame"));
    expect(engine.currentTime).toBeCloseTo(1 / 30);
    await user.click(button("Next cut"));
    expect(onJump).toHaveBeenLastCalledWith(1);

    await user.click(button("Play"));
    expect(engine.isPlaying).toBe(true);
    await user.click(await screen.findByRole("button", { name: "Pause" }));
    expect(engine.isPlaying).toBe(false);
  });

  it("goes to a typed time", async () => {
    const { user, engine } = renderMonitor();
    const field = screen.getByRole("textbox", { name: "Playhead time" });
    // A click chooses the time that is there, so typing replaces it.
    await user.click(field);
    await user.keyboard("1.5s{Enter}");
    expect(engine.currentTime).toBeCloseTo(1.5);
    // The keys belong to the editor again: Space plays instead of typing.
    expect(field).not.toHaveFocus();

    await user.click(field);
    await user.keyboard("soon{Enter}");
    expect(field).toHaveFocus();
    expect(field).toBeInvalid();
  });

  it("offers a start on an empty timeline and cannot play it", () => {
    renderMonitor({ project: makeProject({ clips: [] }) });

    expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
    expect(button("Play")).toBeDisabled();
    expect(screen.getByRole("slider", { name: "Playhead" })).toBeDisabled();
  });

  it("lets the playhead reach an end that falls between frames", async () => {
    // 4.01 s is 120.3 frames at 30 fps.
    renderMonitor({ project: makeProject({ clips: [makeClip("odd", "v1", 0, 4.01)] }) });
    const slider = screen.getByRole<HTMLInputElement>("slider", { name: "Playhead" });

    // Browsers (unlike jsdom) snap a range to whole steps, so a max between steps is out of reach.
    const steps = (Number(slider.max) - Number(slider.min)) / Number(slider.step);
    expect(steps).toBeCloseTo(Math.round(steps), 6);
    fireEvent.change(slider, { target: { value: slider.max } });

    await waitFor(() => expect(slider.value).toBe(slider.max));
  });

  it("shows the safe areas and switches its view", async () => {
    const { user, container, onGuides, onView } = renderMonitor({ guides: true });
    expect(container.querySelectorAll(".video-editor__guide")).toHaveLength(2);

    await user.click(button("Safe areas"));
    expect(onGuides).toHaveBeenCalled();
    await user.click(button("Repeat"));
    expect(button("Repeat")).toHaveAttribute("aria-pressed", "true");
    await user.click(button("Size of the picture: Fit"));
    await user.click(screen.getByRole("menuitemradio", { name: "200%" }));
    expect(onView).toHaveBeenLastCalledWith({ zoom: 2 });
    expect(button("Size of the picture: 200%")).toBeInTheDocument();
  });

  it("chooses the clip under the pointer, or none beside every picture", () => {
    const { container, onPick } = renderMonitor();
    const picture = container.querySelector(".video-editor__canvas-box")!;

    fireEvent.pointerDown(picture, { button: 0, clientX: 50, clientY: 50 });
    expect(onPick).toHaveBeenLastCalledWith(first);
    fireEvent.pointerDown(picture, { button: 0, clientX: 500, clientY: 50 });
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  describe("the handles on the picture", () => {
    it("move the clip, resting on the middle, and size and turn it", () => {
      const { container, onTransform } = renderMonitor({ clip: first });
      const last = () => vi.mocked(onTransform).mock.lastCall;

      // A tenth of the 640 px canvas to the right; 4 px down still counts as the middle.
      const picture = screen.getByRole("button", { name: /^Position/ });
      drag(picture, [0, 0], [64, 4]);
      expect(onTransform).toHaveBeenNthCalledWith(1, first, expect.any(Object), false);
      expect(last()?.[1]).toMatchObject({ x: 0.1, y: 0 });
      expect(last()?.[2]).toBe(true);

      // Twice as far from the middle of the 100 px box.
      const corner = container.querySelector(".video-editor__handle--se")!;
      drag(corner, [100, 100], [150, 150]);
      expect(last()?.[1].scale).toBeCloseTo(2);

      const knob = screen.getByRole("slider", { name: "Turn the picture" });
      drag(knob, [50, 0], [100, 48]);
      expect(last()?.[1].rotation).toBe(90);
    });

    it("answer the arrow keys without moving the playhead", () => {
      const { engine, onTransform } = renderMonitor({ clip: first });
      const picture = screen.getByRole("button", { name: /^Position/ });

      fireEvent.keyDown(picture, { key: "ArrowRight", shiftKey: true });

      expect(vi.mocked(onTransform).mock.lastCall?.[1].x).toBeCloseTo(0.05);
      expect(engine.currentTime).toBe(0);
    });

    it("move and size a title, and lead to its text", async () => {
      const title = makeClip("words", "v2", 0, 2, {
        kind: "title",
        source_id: null,
        title: {
          text: "Hello",
          size: 0.1,
          color: "#ffffff",
          align: "center",
          x: 0.5,
          y: 0.5,
          outline: 0,
          outline_color: "#000000",
        },
      });
      const { container, onTitle, onEditText } = renderMonitor({
        project: makeProject({ clips: [title] }),
        clip: title,
      });
      const box = screen.getByRole("button", { name: /^Position/ });

      drag(box, [0, 0], [64, 36]);
      expect(vi.mocked(onTitle).mock.lastCall).toEqual([
        title,
        { x: expect.closeTo(0.6), y: expect.closeTo(0.6) },
        true,
      ]);
      drag(container.querySelector(".video-editor__handle--se")!, [100, 100], [150, 150]);
      expect(vi.mocked(onTitle).mock.lastCall?.[1].size).toBeCloseTo(0.2);

      fireEvent.doubleClick(box);
      fireEvent.keyDown(box, { key: "Enter" });
      expect(onEditText).toHaveBeenCalledTimes(2);
    });

    it("stay away while the clip is not in the picture or cannot be changed", () => {
      const handles = () => screen.queryByRole("button", { name: /^Position/ });
      const { engine } = renderMonitor({ clip: first });
      expect(handles()).toBeInTheDocument();
      act(() => engine.seek(2.5));
      expect(handles()).not.toBeInTheDocument();
    });

    it("stay away from a locked track", () => {
      const locked = makeProject();
      locked.tracks = locked.tracks.map((item) => ({ ...item, locked: true }));
      renderMonitor({ project: locked, clip: locked.clips[0] });
      expect(screen.queryByRole("button", { name: /^Position/ })).not.toBeInTheDocument();
    });
  });

  describe("the crop", () => {
    const crop = (patch: Partial<typeof first>) => {
      const clip = { ...first, ...patch };
      const { container } = renderMonitor({
        project: makeProject({ clips: [clip] }),
        clip,
        view: { ...RESTING_VIEW, cropping: true },
      });
      expect(screen.getByLabelText("The whole picture")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Position/ })).not.toBeInTheDocument();
      const stage = container.querySelector<HTMLElement>(".video-editor__crop")!;
      const beside = !container.querySelector("[data-cropping]");
      const { left, top, width, height } = stage.style;
      return { beside, box: [left, top, width, height] };
    };
    const { transform } = first;

    it("lies where the clip does, with the rest of the picture around it", () => {
      expect(crop({ transform: { ...transform, x: 0.2, scale: 0.5 } })).toEqual({
        beside: true,
        box: ["288px", "90px", "320px", "180px"],
      });
    });

    it("shows all of the file when a part is cut off already", () => {
      // The left half is 160 px wide in the middle, and the file goes on to the right of it.
      const half = { x: 0, y: 0, width: 0.5, height: 1 };
      expect(crop({ crop: half, transform: { ...transform, scale: 0.5 } })).toEqual({
        beside: true,
        box: ["240px", "90px", "320px", "180px"],
      });
    });

    it.each([
      ["reaches past the picture", { ...transform, scale: 2 }],
      ["is turned", { ...transform, scale: 0.5, rotation: 30 }],
      ["is too small to work on", { ...transform, scale: 0.1 }],
    ])("takes the whole monitor for a file that %s", (_why, moved) => {
      expect(crop({ transform: moved })).toMatchObject({
        beside: false,
        box: ["", "", "640px", "360px"],
      });
    });
  });

  it("shows this frame as the export renders it, until the playhead moves on", async () => {
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:frame");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
    const { user, engine, renderFrame, onError } = renderMonitor();
    act(() => engine.seek(1));

    await user.click(button("Export's frame"));
    const frame = await screen.findByRole("img", { name: /00:01:00 as the export renders it$/ });
    expect(renderFrame).toHaveBeenCalledWith(1);
    expect(create).toHaveBeenCalled();
    act(() => engine.seek(1.5));
    expect(frame).not.toBeInTheDocument();
    expect(revoke).toHaveBeenCalledWith("blob:frame");

    vi.mocked(renderFrame).mockRejectedValue(new Error("No picture"));
    await user.click(button("Export's frame"));
    await waitFor(() => expect(onError).toHaveBeenCalledWith("No picture"));
  });

  it("holds a frame to compare what comes later against", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
    const { user, engine } = renderMonitor();
    act(() => engine.seek(1));

    await user.click(button("Compare"));
    expect(screen.getByText("Held 00:01:00")).toBeInTheDocument();
    const divider = screen.getByRole("slider", { name: "Reference divider" });
    fireEvent.keyDown(divider, { key: "ArrowRight" });
    expect(divider).toHaveAttribute("aria-valuenow", "55");

    const held = screen.getByLabelText("Reference comparison");
    await user.click(within(held).getByRole("button", { name: "Stop comparing" }));
    expect(button("Compare")).toHaveAttribute("aria-pressed", "false");
  });
});
