import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import timelineCss from "@/styles/components/_video-timeline.scss?inline";
import {
  makeClip as clip,
  makeProject as project,
  makeSource,
  makeTrack as track,
} from "@/test/videoProject";

import { createTimelineView, type TimelineViewStore } from "@/workspaces/timeline/lib/timelineView";
import { PreviewEngine, type SourceLocation } from "@/workspaces/timeline/lib/previewEngine";
import {
  clipSelection,
  NOTHING_SELECTED,
  type EditorSelection,
} from "@/workspaces/timeline/lib/selection";
import {
  setDraggedSources,
  SOURCE_DRAG_TYPE,
  type DraggedSource,
} from "@/workspaces/timeline/lib/sourceDrag";
import type { Project, TimeRange } from "@/workspaces/timeline/lib/timeline";
import type { EdgeMode, TimelineTool } from "@/workspaces/timeline/lib/timelineTools";
import { Timeline } from "./Timeline";
import type { MenuPlace } from "./TimelineMenu";

// 100 px per second: a pointer at ORIGIN + 100 * t is at t seconds, since jsdom lays nothing out.
const PPS = 100;
const ORIGIN = 10;
const HEADER = 172;
const at = (seconds: number) => ORIGIN + seconds * PPS;
// Lanes of medium height, top to bottom: V2 0-52, V1 52-104, A1 104-148, A2 148-192.
const V2_Y = 20;
const V1_Y = 80;
const A1_Y = 120;

const SOURCES = new Map<string, SourceLocation>([
  ["still", { path: "/media/still.png", version: "1-1", missing: false }],
  ["film", { path: "/media/film.mp4", version: "1-1", missing: false }],
]);

interface Options {
  project?: Project;
  tool?: TimelineTool;
  edges?: EdgeMode;
  snapping?: boolean;
  selection?: EditorSelection;
  range?: TimeRange | null;
  pxPerSecond?: number;
  sources?: Map<string, SourceLocation>;
  view?: TimelineViewStore;
}

function renderTimeline(options: Options = {}) {
  const doc = options.project ?? project();
  const engine = new PreviewEngine();
  engine.setProject(doc, SOURCES);
  const props = {
    onSelect: vi.fn<(selection: EditorSelection) => void>(),
    onRange: vi.fn<(range: TimeRange | null) => void>(),
    onPreview: vi.fn<(project: Project) => void>(),
    onCommit: vi.fn<(next: Project) => void>(),
    onError: vi.fn<(message: string) => void>(),
    onSeek: vi.fn<(time: number) => void>(),
    onScrub: vi.fn<(time: number) => void>(),
    onDropSources: vi.fn<(paths: string[], time: number, trackId: string) => void>(),
    onZoom: vi.fn<(pxPerSecond: number) => void>(),
    onMenu: vi.fn<(place: MenuPlace) => void>(),
  };
  const timeline = (shown: Project) => (
    <Timeline
      project={shown}
      engine={engine}
      sources={options.sources ?? SOURCES}
      selection={options.selection ?? NOTHING_SELECTED}
      range={options.range ?? null}
      tool={options.tool ?? "select"}
      edges={options.edges ?? "trim"}
      snapping={options.snapping ?? false}
      laneSize="medium"
      pxPerSecond={options.pxPerSecond ?? PPS}
      view={options.view ?? createTimelineView()}
      {...props}
    />
  );
  const view = render(timeline(doc));
  const find = (selector: string) => view.container.querySelector(selector) as HTMLElement;
  return {
    ...props,
    engine,
    view,
    find,
    /** Shows the project after an edit. */
    again: (next: Project) => view.rerender(timeline(next)),
    lanes: find(".video-timeline__lanes"),
    scroller: find(".video-timeline__scroll"),
  };
}

const clipNamed = (start: string) =>
  screen.getByRole("button", { name: new RegExp(`^still\\.png, ${start} to`) });

interface Point {
  x: number;
  y?: number;
}

const press = (element: Element, { x, y = V1_Y }: Point, keys = {}) =>
  fireEvent.pointerDown(element, { button: 0, clientX: x, clientY: y, ...keys });
const move = ({ x, y = V1_Y }: Point) => fireEvent.pointerMove(window, { clientX: x, clientY: y });
const release = ({ x, y = V1_Y }: Point) => fireEvent.pointerUp(window, { clientX: x, clientY: y });
/** Presses, moves and lets go; ``keys`` are held at the press. */
function drag(element: Element, from: Point, to: Point, keys = {}) {
  press(element, from, keys);
  move(to);
  release(to);
}

type Edited = ReturnType<typeof vi.fn<(project: Project) => void>>;
const edited = (callback: Edited) => callback.mock.lastCall?.[0];
/** The clip as the last call of a preview or commit callback left it. */
const placed = (callback: Edited, id: string) =>
  edited(callback)?.clips.find((item) => item.id === id);

describe("Timeline", () => {
  const capture = Element.prototype.setPointerCapture;
  beforeAll(() => {
    Element.prototype.setPointerCapture = () => undefined;
  });
  afterAll(() => {
    Element.prototype.setPointerCapture = capture;
  });

  describe("choosing", () => {
    it("selects a clip on click and adds to the selection with Shift", () => {
      const { onSelect } = renderTimeline({ selection: clipSelection(["second"]) });

      press(clipNamed("00:00:00"), { x: at(1) });
      expect(onSelect).toHaveBeenLastCalledWith(clipSelection(["first"]));

      press(clipNamed("00:00:00"), { x: at(1) }, { shiftKey: true });
      expect(onSelect).toHaveBeenLastCalledWith(clipSelection(["second", "first"]));
    });

    it("leaves one of several chosen clips on a click, but not on a drag", () => {
      const { onSelect, onCommit } = renderTimeline({
        selection: clipSelection(["first", "second"]),
      });

      drag(clipNamed("00:00:00"), { x: at(1) }, { x: at(1.5) });
      expect(onSelect).not.toHaveBeenCalled();
      expect(placed(onCommit, "second")?.start).toBeCloseTo(3.5);

      press(clipNamed("00:00:00"), { x: at(1) });
      release({ x: at(1) });
      expect(onSelect).toHaveBeenLastCalledWith(clipSelection(["first"]));
    });

    it("chooses a clip from the keyboard, Shift+Enter adding it", () => {
      const { onSelect } = renderTimeline({ selection: clipSelection(["second"]) });

      fireEvent.keyDown(clipNamed("00:00:00"), { key: "Enter" });
      expect(onSelect).toHaveBeenLastCalledWith(clipSelection(["first"]));

      fireEvent.keyDown(clipNamed("00:00:00"), { key: "Enter", shiftKey: true });
      expect(onSelect).toHaveBeenLastCalledWith(clipSelection(["second", "first"]));
    });

    it("chooses the gap that is clicked and goes there", () => {
      const { onSelect, onSeek, lanes } = renderTimeline({ selection: clipSelection(["first"]) });

      press(lanes, { x: at(2.5) });
      release({ x: at(2.5) });

      expect(onSelect).toHaveBeenLastCalledWith({
        ...NOTHING_SELECTED,
        gap: { trackId: "v1", start: 2, end: 3 },
      });
      expect(onSeek).toHaveBeenLastCalledWith(2.5);
    });

    it("selects the clips a box drawn over empty lane space touches", () => {
      const { onSelect, lanes, find } = renderTimeline();

      press(lanes, { x: at(2.5), y: V2_Y });
      move({ x: at(2.51), y: V2_Y });
      expect(onSelect).not.toHaveBeenCalled();
      // From V2 down into V1, across the second clip only.
      move({ x: at(3.5) });
      expect(onSelect).toHaveBeenLastCalledWith(clipSelection(["second"]));
      expect(find(".video-timeline__marquee")).not.toBeNull();
      release({ x: at(3.5) });
      expect(find(".video-timeline__marquee")).toBeNull();
    });

    it("opens its menu on a clip, which it chooses, and on the gap beside it", () => {
      const { onMenu, onSelect, lanes } = renderTimeline();

      fireEvent.contextMenu(clipNamed("00:00:00"), { clientX: at(1), clientY: V1_Y });
      expect(onSelect).toHaveBeenLastCalledWith(clipSelection(["first"]));
      expect(onMenu).toHaveBeenLastCalledWith({ x: at(1), y: V1_Y, on: "clip" });

      fireEvent.contextMenu(lanes, { clientX: at(2.5), clientY: V1_Y });
      expect(onMenu).toHaveBeenLastCalledWith({ x: at(2.5), y: V1_Y, on: "gap" });
      fireEvent.contextMenu(lanes, { clientX: at(8), clientY: V1_Y });
      expect(onMenu).toHaveBeenLastCalledWith({ x: at(8), y: V1_Y, on: "empty" });
    });
  });

  describe("moving", () => {
    it("drags a clip along its track, previewing it and recording one step on release", () => {
      const { onPreview, onCommit } = renderTimeline({ selection: clipSelection(["first"]) });

      press(clipNamed("00:00:00"), { x: at(1) });
      move({ x: at(1.5) });
      expect(placed(onPreview, "first")?.start).toBeCloseTo(0.5);
      expect(onCommit).not.toHaveBeenCalled();

      release({ x: at(1.5) });
      expect(placed(onCommit, "first")?.start).toBeCloseTo(0.5);
      expect(onCommit).toHaveBeenCalledOnce();
    });

    it("snaps a dragged edge onto its neighbour and shows where it landed", () => {
      const { onPreview, find } = renderTimeline({ snapping: true });

      press(clipNamed("00:00:00"), { x: at(1) });
      // 0.96 s puts the end 0.04 s short of the next clip, inside the 8 px snap distance.
      move({ x: at(1.96) });
      expect(placed(onPreview, "first")?.start).toBeCloseTo(1);
      expect(find(".video-timeline__snap").style.left).toBe(`${at(3)}px`);

      release({ x: at(1.96) });
      expect(find(".video-timeline__snap")).toBeNull();
    });

    it("says why a clip cannot go where it is dragged and keeps it where it could", () => {
      const doc = project({
        tracks: [track("v2", "video", { locked: true }), track("v1", "video")],
      });
      const { onCommit, onError } = renderTimeline({ project: doc });

      press(clipNamed("00:00:00"), { x: at(1) });
      move({ x: at(1), y: V2_Y });
      expect(screen.getByText(/V2/, { selector: ".video-timeline__note" })).toHaveClass(
        "video-timeline__note--refused",
      );

      release({ x: at(1), y: V2_Y });
      expect(onCommit).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledWith(expect.stringMatching(/V2/));
    });

    it("slips the take under a clip that is dragged with Alt", () => {
      const doc = project({
        sources: [makeSource("film", "film.mp4", "video", { duration: 10 })],
        clips: [clip("shot", "v1", 0, 2, { kind: "video", source_id: "film", source_in: 3 })],
      });
      const { onCommit } = renderTimeline({ project: doc });

      drag(
        screen.getByRole("button", { name: /^film\.mp4/ }),
        { x: at(1) },
        { x: at(2) },
        { altKey: true },
      );

      expect(placed(onCommit, "shot")).toMatchObject({ start: 0, source_in: 2 });
    });

    it("moves a whole track among those of its kind", () => {
      const { onCommit, find } = renderTimeline();
      const header = find(".video-timeline__header");
      Object.defineProperty(header, "offsetHeight", { value: 52 });

      drag(header, { x: 20, y: 20 }, { x: 20, y: 75 });

      expect(edited(onCommit)?.tracks.map((item) => item.id)).toEqual(["v1", "v2", "a1", "a2"]);
    });
  });

  describe("a clip's handles", () => {
    it("trims a clip's end, and takes the rest along when edges ripple", () => {
      const trimmed = renderTimeline();
      drag(trimmed.find('[data-clip="first"] [data-edge="end"]'), { x: at(2) }, { x: at(1.5) });
      expect(placed(trimmed.onPreview, "first")?.duration).toBeCloseTo(1.5);
      expect(placed(trimmed.onCommit, "first")?.duration).toBeCloseTo(1.5);
      expect(placed(trimmed.onCommit, "second")?.start).toBeCloseTo(3);
      trimmed.view.unmount();

      const rippled = renderTimeline({ edges: "ripple" });
      drag(rippled.find('[data-clip="first"] [data-edge="end"]'), { x: at(2) }, { x: at(1.5) });
      expect(placed(rippled.onCommit, "second")?.start).toBeCloseTo(2.5);
    });

    it("ripples an edge that is dragged with Shift, whatever edges do", () => {
      const { onCommit, find } = renderTimeline();

      drag(
        find('[data-clip="first"] [data-edge="end"]'),
        { x: at(2) },
        { x: at(1.5) },
        { shiftKey: true },
      );

      expect(placed(onCommit, "second")?.start).toBeCloseTo(2.5);
    });

    it("drags a fade in from the corner, up to where the fade out begins", () => {
      const doc = project({ clips: [clip("first", "v1", 0, 2, { fade_out: 0.5 })] });
      const { onCommit, find } = renderTimeline({ project: doc });

      drag(find('[data-fade="in"]'), { x: at(0) }, { x: at(1) });
      expect(placed(onCommit, "first")?.fade_in).toBeCloseTo(1);
      drag(find('[data-fade="in"]'), { x: at(0) }, { x: at(1.9) });
      expect(placed(onCommit, "first")?.fade_in).toBeCloseTo(1.5);
    });

    it("sets a sound's volume by its line, resting at 100% on the way", () => {
      const doc = project({
        sources: [makeSource("film", "film.mp4", "video", { duration: 10 })],
        clips: [clip("sound", "a1", 0, 2, { kind: "audio", source_id: "film", gain: 0.5 })],
      });
      const { onCommit, find } = renderTimeline({ project: doc });
      const line = find("[data-volume]");

      // The lane is 44 px high for 0 to 200%, so 11 px up is half a level more.
      drag(line, { x: at(1), y: A1_Y }, { x: at(1), y: A1_Y - 10.5 });
      expect(placed(onCommit, "sound")?.gain).toBe(1);
      drag(line, { x: at(1), y: A1_Y }, { x: at(1), y: A1_Y - 100 });
      expect(placed(onCommit, "sound")?.gain).toBe(2);
    });

    it("moves a keyframe of every setting, and goes to it on a click", () => {
      const still = clip("first", "v1", 1, 4);
      const key = { time: 1, value: 1, easing: "linear" as const };
      const doc = project({
        clips: [{ ...still, keyframes: { ...still.keyframes, x: [key], scale: [key] } }],
      });
      const { onCommit, onSeek, find } = renderTimeline({ project: doc });
      const mark = find("[data-key]");

      press(mark, { x: at(2) });
      release({ x: at(2) });
      expect(onSeek).toHaveBeenCalledWith(2);

      drag(mark, { x: at(2) }, { x: at(3) });
      const keyframes = placed(onCommit, "first")?.keyframes;
      expect(keyframes?.x[0].time).toBeCloseTo(2);
      expect(keyframes?.scale[0].time).toBeCloseTo(2);
    });

    it("answers the arrow keys on the handles of a chosen clip", () => {
      const { onCommit, find } = renderTimeline({ selection: clipSelection(["first"]) });
      const end = find('[data-clip="first"] [data-edge="end"]');
      expect(end).toHaveAttribute("tabindex", "0");
      expect(find('[data-clip="second"] [data-edge="end"]')).toHaveAttribute("tabindex", "-1");

      fireEvent.keyDown(end, { key: "ArrowLeft" });
      expect(placed(onCommit, "first")?.duration).toBeCloseTo(2 - 1 / 30);
      fireEvent.keyDown(find('[data-clip="first"] [data-fade="out"]'), {
        key: "ArrowLeft",
        shiftKey: true,
      });
      expect(placed(onCommit, "first")?.fade_out).toBeCloseTo(10 / 30);
    });
  });

  describe("dissolves", () => {
    const joined = () =>
      project({
        clips: [clip("first", "v1", 0, 2), clip("second", "v1", 1.5, 2)],
        transitions: [{ id: "mix", from_clip_id: "first", to_clip_id: "second" }],
      });

    it("selects one from its mark, by pointer and by key", async () => {
      const user = userEvent.setup();
      const { onSelect } = renderTimeline({ project: joined() });
      const dissolve = screen.getByRole("button", { name: "Cross-dissolve, 0.50 seconds" });

      press(dissolve, { x: at(1.7) });
      expect(onSelect).toHaveBeenLastCalledWith({ ...NOTHING_SELECTED, transitionId: "mix" });

      onSelect.mockClear();
      dissolve.focus();
      await user.keyboard("{Enter}");
      expect(onSelect).toHaveBeenLastCalledWith({ ...NOTHING_SELECTED, transitionId: "mix" });
    });

    it("gets longer by an edge, pulling the next clip forward", () => {
      const { onCommit, find } = renderTimeline({ project: joined() });

      drag(find('[data-dissolve-edge="start"]'), { x: at(1.5) }, { x: at(1.2) });

      expect(placed(onCommit, "second")?.start).toBeCloseTo(1.2);
    });
  });

  describe("tools", () => {
    it("cuts a clip where the blade is clicked and draws the cut line while hovering", () => {
      const { onCommit, lanes, find } = renderTimeline({ tool: "blade" });

      fireEvent.pointerMove(lanes, { clientX: at(1), clientY: V1_Y });
      const blade = find(".video-timeline__blade");
      expect(blade.style.display).toBe("block");
      expect(blade.style.left).toBe(`${at(1)}px`);

      press(clipNamed("00:00:00"), { x: at(1) });
      expect(edited(onCommit)?.clips.filter((item) => item.track_id === "v1")).toHaveLength(3);
      expect(blade.style.display).toBe("none");
    });

    it("marks a range by dragging with the Range tool, and clears it on a click", () => {
      const { onRange, lanes } = renderTimeline({ tool: "range" });

      drag(lanes, { x: at(2) }, { x: at(1) });
      expect(onRange).toHaveBeenLastCalledWith({ start: 1, end: 2 });

      press(clipNamed("00:00:00"), { x: at(1) });
      release({ x: at(1) });
      expect(onRange).toHaveBeenLastCalledWith(null);
    });
  });

  describe("the ruler", () => {
    it("labels whole seconds plainly and half seconds on whole frames", () => {
      const labels = (view: ReturnType<typeof renderTimeline>["view"]) =>
        [...view.container.querySelectorAll(".video-timeline__tick")]
          .slice(0, 4)
          .map((tick) => tick.textContent);
      const doc = { ...project(), frame_rate: 25 };

      const seconds = renderTimeline({ project: doc });
      expect(labels(seconds.view)).toEqual(["0:00", "0:01", "0:02", "0:03"]);
      seconds.view.unmount();

      // Zoomed in to half seconds: at 25 fps half a second rounds down to frame 12.
      const halves = renderTimeline({ project: doc, pxPerSecond: 200 });
      expect(labels(halves.view)).toEqual(["00:00:00", "00:00:12", "00:01:00", "00:01:12"]);
    });

    it("scrubs along it, and marks a range with Shift", () => {
      const { onSeek, onScrub, onRange } = renderTimeline();
      const ruler = screen.getByRole("slider", { name: "Timeline position" });

      drag(ruler, { x: at(0.5) }, { x: at(0.8) });
      expect(onScrub.mock.calls.map(([time]) => time)).toEqual([0.5, 0.8, 0.8]);
      expect(onSeek).not.toHaveBeenCalled();

      drag(ruler, { x: at(1) }, { x: at(2) }, { shiftKey: true });
      expect(onRange).toHaveBeenLastCalledWith({ start: 1, end: 2 });
    });

    it("goes to a marker, and moves it when it is dragged", () => {
      const doc = project({ markers: [{ id: "m", time: 1.5, name: "Drop", note: "" }] });
      const { onSeek, onCommit } = renderTimeline({ project: doc });
      const marker = screen.getByRole("button", { name: "Drop, 00:01:15" });

      press(marker, { x: at(1.5) });
      release({ x: at(1.5) });
      expect(onSeek).toHaveBeenLastCalledWith(1.5);
      expect(onCommit).not.toHaveBeenCalled();

      drag(marker, { x: at(1.5) }, { x: at(2.5) });
      expect(edited(onCommit)?.markers[0].time).toBeCloseTo(2.5);
    });

    it("changes the marked range by its ends and clears it", () => {
      const { onRange, find } = renderTimeline({ range: { start: 1, end: 3 } });
      expect(screen.getByText("2.00 s")).toBeInTheDocument();

      drag(find('[data-range-edge="end"]'), { x: at(3) }, { x: at(2) });
      expect(onRange).toHaveBeenLastCalledWith({ start: 1, end: 2 });
      // An end never passes the other one.
      drag(find('[data-range-edge="start"]'), { x: at(1) }, { x: at(5) });
      expect(onRange.mock.lastCall?.[0]?.start).toBeLessThan(3);

      press(screen.getByRole("button", { name: "Clear the range" }), { x: at(2) });
      expect(onRange).toHaveBeenLastCalledWith(null);
    });
  });

  describe("dropping files", () => {
    const over = (lanes: HTMLElement, kind: "dragOver" | "drop", { x, y = V1_Y }: Point) => {
      const dataTransfer = {
        types: [SOURCE_DRAG_TYPE],
        getData: () => JSON.stringify(["/media/a.mp4", "/media/b.png"]),
        dropEffect: "none",
      };
      const event = createEvent[kind](lanes, { dataTransfer });
      Object.defineProperties(event, { clientX: { value: x }, clientY: { value: y } });
      fireEvent(lanes, event);
    };
    const files: DraggedSource[] = [
      { path: "/media/a.mp4", kind: "video", duration: 2 },
      { path: "/media/b.png", kind: "image", duration: null },
    ];

    it("shows where they will lie and for how long, and places them in order", () => {
      setDraggedSources(files);
      const { onDropSources, lanes, find } = renderTimeline();

      over(lanes, "dragOver", { x: at(1) });
      const ghost = find(".video-timeline__ghost");
      // Two seconds of video and a still of the usual five.
      expect(ghost.style.left).toBe(`${at(1)}px`);
      expect(ghost.style.width).toBe(`${7 * PPS}px`);
      expect(ghost).not.toHaveClass("video-timeline__ghost--refused");
      over(lanes, "dragOver", { x: at(1), y: A1_Y });
      expect(find(".video-timeline__ghost")).toHaveClass("video-timeline__ghost--refused");

      over(lanes, "drop", { x: at(1) });
      expect(onDropSources).toHaveBeenCalledWith(["/media/a.mp4", "/media/b.png"], 1, "v1");
      expect(find(".video-timeline__ghost")).toBeNull();
    });

    it("keeps its mark while the pointer crosses the clips on a track", () => {
      setDraggedSources(files);
      const { lanes, find } = renderTimeline();
      over(lanes, "dragOver", { x: at(1) });

      // Both come before the next frame, and not every browser names the element that follows.
      act(() => {
        fireEvent.dragLeave(lanes, { relatedTarget: null });
        over(lanes, "dragOver", { x: at(1) });
      });

      expect(find(".video-timeline__ghost")).toBeInTheDocument();
    });

    it("refuses a drop below the last track", () => {
      const { onDropSources, onError, lanes } = renderTimeline();

      over(lanes, "drop", { x: at(1), y: 900 });

      expect(onDropSources).not.toHaveBeenCalled();
      expect(onError).toHaveBeenCalledWith("Drop the file on a track.");
    });

    it("invites a first drop on an empty timeline", () => {
      renderTimeline({ project: project({ clips: [] }) });
      expect(screen.getByText("Drag files here from Media")).toBeInTheDocument();
    });
  });

  describe("the view", () => {
    it("fetches only the filmstrip tiles in view, and the ones it scrolls to", async () => {
      const doc = project({
        sources: [makeSource("film", "film.mp4", "video", { duration: 60 })],
        clips: [clip("long", "v1", 0, 60, { kind: "video", source_id: "film" })],
      });
      const { view, scroller } = renderTimeline({ project: doc });
      const starts = () =>
        [...view.container.querySelectorAll<HTMLElement>(".video-timeline__film")].map(
          (tile) => /start=([\d.]+)/.exec(tile.style.getPropertyValue("--film"))?.[1],
        );
      // 1000 px wide: 8.28 s of lanes plus a view either side; tiles are eight seconds here.
      expect((1000 - HEADER) / PPS).toBeCloseTo(8.28);
      await waitFor(() => expect(starts()).toEqual(["0.00", "8.00", "16.00"]));

      scroller.scrollLeft = at(30);
      fireEvent.scroll(scroller);
      await waitFor(() => expect(starts()).toEqual(["16.00", "24.00", "32.00", "40.00"]));
    });

    it("tells what stretch of time it shows", () => {
      const store = createTimelineView();
      const { scroller } = renderTimeline({ view: store });
      expect(store.get().start).toBe(0);
      expect(store.get().end).toBeCloseTo((1000 - HEADER - ORIGIN) / PPS);

      scroller.scrollLeft = at(2);
      fireEvent.scroll(scroller);
      expect(store.get().start).toBeCloseTo(2);
    });

    it("moves the playhead line with the clock", () => {
      const { engine, find } = renderTimeline();
      engine.seek(2);
      expect(find(".video-timeline__playhead").style.transform).toBe(`translateX(${at(2)}px)`);
    });

    it("zooms with Ctrl and the wheel, and scrolls sideways with a plain wheel", () => {
      const { onZoom, scroller } = renderTimeline();

      fireEvent.wheel(scroller, { deltaY: -100, ctrlKey: true, clientX: 400 });
      expect(onZoom).toHaveBeenLastCalledWith(PPS * 1.25);

      const before = scroller.scrollLeft;
      fireEvent.wheel(scroller, { deltaY: 120 });
      expect(scroller.scrollLeft).toBe(before + 120);
    });

    it("starts in full, and shows first clips in full when they need more room", () => {
      const store = createTimelineView();
      const { onZoom, view, again } = renderTimeline({
        project: project({ clips: [] }),
        view: store,
      });
      const lanes = 1000 - HEADER - ORIGIN;
      onZoom.mockClear();

      again(project({ clips: [clip("short", "v1", 0, 5)] }));
      expect(onZoom).not.toHaveBeenCalled();
      again(project({ clips: [] }));
      again(project({ clips: [clip("long", "v1", 0, 100)] }));
      expect(onZoom).toHaveBeenLastCalledWith(expect.closeTo(lanes / 104));

      onZoom.mockClear();
      again(project({ clips: [clip("long", "v1", 0, 200)] }));
      expect(onZoom).not.toHaveBeenCalled();
      view.unmount();
    });

    it("draws fades, speed and a missing source on the clip", () => {
      const doc = project({
        clips: [{ ...clip("first", "v1", 0, 2), fade_in: 0.5, speed: 2 }],
      });
      const { find } = renderTimeline({
        project: doc,
        sources: new Map([["still", { path: "/media/still.png", version: "", missing: true }]]),
      });
      const shown = find('[data-clip="first"]');

      expect(within(shown).getByRole("button", { name: /, missing$/ })).toBeInTheDocument();
      expect(shown).toHaveClass("video-timeline__clip--missing");
      expect(within(shown).getByText("2×")).toBeInTheDocument();
      expect(find(".video-timeline__fade--in").style.width).toBe("50px");
    });

    it("leaves a name out where a fade takes its room", () => {
      const faded = (fade_in: number) =>
        project({
          sources: [makeSource("tone", "tone.wav", "audio")],
          clips: [clip("sound", "a1", 0, 0.8, { kind: "audio", source_id: "tone", fade_in })],
        });
      const short = renderTimeline({ project: faded(0.1) });
      expect(screen.getByText("tone.wav")).toBeInTheDocument();
      short.view.unmount();

      renderTimeline({ project: faded(0.8) });
      expect(screen.queryByText("tone.wav")).not.toBeInTheDocument();
    });

    it("asks for frames as sharp as the screen", () => {
      const doc = project({
        sources: [makeSource("film", "film.mp4", "video")],
        clips: [clip("shot", "v1", 0, 4, { kind: "video", source_id: "film" })],
      });
      const height = (density: number) => {
        vi.stubGlobal("devicePixelRatio", density);
        const { view, find } = renderTimeline({ project: doc });
        const film = find(".video-timeline__film").style.getPropertyValue("--film");
        view.unmount();
        vi.unstubAllGlobals();
        return /height=(\d+)/.exec(film)?.[1];
      };
      expect([height(1), height(2)]).toEqual(["48", "96"]);
    });

    it("names a video's own sound only once it is out of step", () => {
      const pair = (start: number) =>
        project({
          sources: [makeSource("film", "film.mp4", "video", { duration: 10 })],
          clips: [
            clip("shot", "v1", 0, 2, { kind: "video", source_id: "film", link_id: "pair" }),
            clip("sound", "a1", start, 2, { kind: "audio", source_id: "film", link_id: "pair" }),
          ],
        });
      const together = renderTimeline({ project: pair(0) });
      expect(screen.getAllByText("film.mp4")).toHaveLength(1);
      together.view.unmount();

      renderTimeline({ project: pair(0.5) });
      expect(screen.getAllByText("film.mp4")).toHaveLength(2);
    });
  });

  describe("track headers", () => {
    const tracksOf = (onCommit: Edited) => edited(onCommit)?.tracks ?? [];
    const trackOf = (onCommit: Edited, id: string) =>
      tracksOf(onCommit).find((item) => item.id === id);

    it("switch what is seen and heard, and lead to the rest in a menu", async () => {
      const user = userEvent.setup();
      const { onCommit } = renderTimeline();

      await user.click(screen.getByRole("button", { name: "Mute A1" }));
      expect(trackOf(onCommit, "a1")?.muted).toBe(true);
      await user.click(screen.getByRole("button", { name: "Solo A1" }));
      expect(trackOf(onCommit, "a1")?.solo).toBe(true);
      await user.click(screen.getByRole("button", { name: "Hide V2" }));
      expect(trackOf(onCommit, "v2")?.hidden).toBe(true);

      const pick = async (name: string, item: string | RegExp, role = "menuitemcheckbox") => {
        await user.click(screen.getByRole("button", { name: `${name} options` }));
        await user.click(await screen.findByRole(role, { name: item }));
      };
      await pick("V1", /^Locked/);
      expect(trackOf(onCommit, "v1")?.locked).toBe(true);
      await pick("A1", /^Sync lock/);
      expect(trackOf(onCommit, "a1")?.sync_lock).toBe(false);
      await pick("V1", "Move up", "menuitem");
      expect(tracksOf(onCommit).map((item) => item.id)).toEqual(["v1", "v2", "a1", "a2"]);
      await pick("A2", "Remove track", "menuitem");
      expect(tracksOf(onCommit).map((item) => item.id)).toEqual(["v2", "v1", "a1"]);

      await user.click(screen.getByRole("button", { name: "V1 options" }));
      expect(await screen.findByRole("menuitem", { name: /^Remove track/ })).toBeDisabled();
    });

    it("show only what is not as usual, and unlock from there", async () => {
      const user = userEvent.setup();
      const usual = renderTimeline();
      expect(screen.queryByRole("img", { name: "Sync lock off" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Unlock V1" })).not.toBeInTheDocument();
      usual.view.unmount();

      const { onCommit } = renderTimeline({
        project: project({
          tracks: [
            track("v1", "video", { locked: true }),
            track("a1", "audio", { sync_lock: false, speech: true }),
          ],
        }),
      });
      expect(screen.getByRole("img", { name: "Sync lock off" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "Speech" })).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Unlock V1" }));
      expect(trackOf(onCommit, "v1")?.locked).toBe(false);
    });

    it("set a track's level, previewing it while the slider is held", () => {
      const { onPreview, onCommit } = renderTimeline();
      const level = screen.getByRole("slider", { name: "Level of A1" });

      fireEvent.change(level, { target: { value: "0.5" } });
      expect(trackOf(onPreview, "a1")?.gain).toBe(0.5);
      fireEvent.doubleClick(level);
      expect(trackOf(onCommit, "a1")?.gain).toBe(1);
    });

    it("rename a track in place, or not after all", async () => {
      const user = userEvent.setup();
      const { onCommit } = renderTimeline();
      const rename = async (text: string) => {
        await user.dblClick(screen.getByText("A1"));
        const name = screen.getByRole("textbox", { name: "Name of A1" });
        await user.clear(name);
        await user.type(name, text);
      };

      await rename("x{Escape}");
      expect(onCommit).not.toHaveBeenCalled();
      expect(screen.getByText("A1")).toBeInTheDocument();
      await rename("Music{Enter}");
      expect(trackOf(onCommit, "a1")?.name).toBe("Music");
    });

    it("fold a track to a low row of names without pictures", async () => {
      const user = userEvent.setup();
      const open = renderTimeline();
      await user.click(screen.getByRole("button", { name: "Fold V1" }));
      expect(trackOf(open.onCommit, "v1")?.collapsed).toBe(true);
      open.view.unmount();

      const doc = project();
      doc.tracks = doc.tracks.map((item) =>
        item.id === "v1" ? { ...item, collapsed: true } : item,
      );
      const { find } = renderTimeline({ project: doc });
      const lane = find('[data-track="v1"]');
      expect(lane.style.height).toBe("24px");
      expect(within(lane).getAllByRole("button", { name: /^still\.png, / })).toHaveLength(2);
      expect(lane.querySelector(".video-timeline__film")).toBeNull();
      expect(screen.getByRole("button", { name: "Unfold V1" })).toBeInTheDocument();
      // Only the folded lane shrinks.
      expect(find('[data-track="a1"]').style.height).toBe("44px");
    });

    it("centers folded clip labels cleanly inside the slim clip box", () => {
      const style = document.createElement("style");
      style.textContent = timelineCss;
      document.head.append(style);
      try {
        const doc = project({
          tracks: [track("v1", "video", { collapsed: true }), track("a1", "audio")],
          sources: [
            makeSource("still", "still.png", "image"),
            makeSource("tone", "tone.wav", "audio"),
          ],
          clips: [
            clip("folded-clip", "v1", 0, 2, { kind: "image", source_id: "still" }),
            clip("open-clip", "a1", 0, 2, { kind: "audio", source_id: "tone" }),
          ],
        });
        const { find } = renderTimeline({ project: doc });

        const foldedLane = find('[data-track="v1"]');
        const openLane = find('[data-track="a1"]');
        expect(foldedLane).toHaveClass("video-timeline__lane--folded");
        expect(openLane).not.toHaveClass("video-timeline__lane--folded");

        const foldedClip = find('[data-clip="folded-clip"]');
        const foldedLabel = foldedClip.querySelector<HTMLElement>(".video-timeline__label")!;
        const foldedClipStyle = getComputedStyle(foldedClip);
        const foldedLabelStyle = getComputedStyle(foldedLabel);
        const clipHeight =
          Number.parseFloat(foldedLane.style.height) -
          1 -
          Number.parseFloat(foldedClipStyle.top) -
          Number.parseFloat(foldedClipStyle.bottom);
        const labelLinePx = Number.parseFloat(foldedLabelStyle.getPropertyValue("--line")) * 16;

        expect(foldedClipStyle.top).toBe("2px");
        expect(foldedClipStyle.bottom).toBe("1px");
        expect(foldedLabelStyle.top).toBe("0px");
        expect(foldedLabelStyle.bottom).toBe("0px");
        expect(foldedLabelStyle.getPropertyValue("inset-inline")).toBe("16px");
        // Must clear the 3px top and 3px bottom inset selection ring without clipping glyphs.
        expect(clipHeight - 6).toBeGreaterThanOrEqual(labelLinePx);

        const openClip = find('[data-clip="open-clip"]');
        const openLabel = openClip.querySelector<HTMLElement>(".video-timeline__label")!;
        expect(getComputedStyle(openClip).top).toBe("3px");
        expect(getComputedStyle(openClip).bottom).toBe("2px");
        expect(getComputedStyle(openLabel).top).toBe("4px");
        expect(getComputedStyle(openLabel).bottom).toBe("auto");
        expect(getComputedStyle(openLabel).getPropertyValue("--line").trim()).toBe("1rem");
      } finally {
        style.remove();
      }
    });
  });
});
