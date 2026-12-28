import { formatTimecode } from "@/entities/edit/timecode";
import {
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { slipClipBy } from "@/workspaces/timeline/lib/assembly";
import { setDissolveDuration } from "@/workspaces/timeline/lib/dissolves";
import { gapAt } from "@/workspaces/timeline/lib/gaps";
import { clipValueAt, moveKeyframes, shiftGain } from "@/workspaces/timeline/lib/keyframes";
import type { Lane } from "@/workspaces/timeline/lib/lanes";
import { updateMarker } from "@/workspaces/timeline/lib/markers";
import { dragPointer } from "@/workspaces/timeline/lib/pointerDrag";
import type { PreviewEngine } from "@/workspaces/timeline/lib/previewEngine";
import {
  clipSelection,
  NOTHING_SELECTED,
  type EditorSelection,
} from "@/workspaces/timeline/lib/selection";
import { percent, seconds } from "@/entities/edit/sliderUnits";
import {
  draggedSources,
  readDroppedPaths,
  SOURCE_DRAG_TYPE,
} from "@/workspaces/timeline/lib/sourceDrag";
import {
  clipEnd,
  clipTrackKind,
  EPSILON,
  MIN_CLIP_SECONDS,
  moveClipsFlush,
  moveTrack,
  snapBlockDelta,
  snapTargets,
  snapTo,
  snapToFrame,
  splitClips,
  STILL_SECONDS,
  tracksOfKind,
  transitionOverlap,
  trimClipFlush,
  updateClip,
  withLinked,
  type Clip,
  type EditResult,
  type Project,
  type TimeRange,
  type TrimEdge,
} from "@/workspaces/timeline/lib/timeline";
import type { EdgeMode, TimelineTool } from "@/workspaces/timeline/lib/timelineTools";
import { rippleTrim, rollTrim } from "@/workspaces/timeline/lib/trimming";
import type { MenuPlace } from "@/workspaces/timeline/components/TimelineMenu";
import type { PointerNoteState } from "@/workspaces/timeline/components/PointerNote";

/** How near, in pixels, a dragged time has to come to another to snap to it. */
const SNAP_PX = 8;
const MAX_GAIN = 2;
/** Volume this near 100% goes to it, so the usual level is easy to find again. */
const USUAL_GAIN_WITHIN = 0.05;
const GAIN_KEY_STEP = 0.05;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where dragged files would land. */
export interface DropGhost {
  trackId: string;
  start: number;
  duration: number;
  /** A sound over a video track, a picture over an audio track, or a locked track. */
  refused: boolean;
}

/** What the drag in progress shows beside the clips it moves. */
interface Feedback {
  /** Hides handles and keeps the grabbing cursor. */
  dragging: boolean;
  note: PointerNoteState | null;
  snapAt: number | null;
  marquee: Box | null;
}

const IDLE: Feedback = { dragging: false, note: null, snapAt: null, marquee: null };

/** One moment of a drag: the edit it makes there, and what to say about it. */
interface Step {
  result: EditResult;
  note: string;
  snapAt?: number | null;
}

interface GestureOptions {
  project: Project;
  engine: PreviewEngine;
  selection: EditorSelection;
  onSelect: (selection: EditorSelection) => void;
  range: TimeRange | null;
  onRange: (range: TimeRange | null) => void;
  tool: TimelineTool;
  edges: EdgeMode;
  snapping: boolean;
  lanes: readonly Lane[];
  lanesRef: RefObject<HTMLDivElement | null>;
  bladeRef: RefObject<HTMLDivElement | null>;
  pxPerSecond: number;
  /** Where 00:00 is, in pixels. */
  origin: number;
  onPreview: (project: Project) => void;
  onCommit: (project: Project) => void;
  onError: (message: string) => void;
  onSeek: (time: number) => void;
  /** A seek from dragging the playhead along the ruler, which sounds the audio there. */
  onScrub: (time: number) => void;
  onDropSources: (paths: string[], time: number, trackId: string) => void;
  onMenu: (place: MenuPlace) => void;
}

const isAdditive = (event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) =>
  event.shiftKey || event.ctrlKey || event.metaKey;

function signedFrames(length: number, frameRate: number): string {
  const frames = Math.round(length * frameRate);
  return `${frames < 0 ? "-" : "+"}${Math.abs(frames)}f`;
}

/** Everything a press, a drag, a drop or a key does on the ruler, the tracks and the clips. */
export function useTimelineGestures({
  project,
  engine,
  selection,
  onSelect,
  range,
  onRange,
  tool,
  edges,
  snapping,
  lanes,
  lanesRef,
  bladeRef,
  pxPerSecond,
  origin,
  onPreview,
  onCommit,
  onError,
  onSeek,
  onScrub,
  onDropSources,
  onMenu,
}: GestureOptions) {
  const [feedback, setFeedback] = useState<Feedback>(IDLE);
  const [ghost, setGhost] = useState<DropGhost | null>(null);
  const draggingRef = useRef(false);

  const { frame_rate: frameRate } = project;
  const frame = (time: number) => snapToFrame(time, frameRate);
  const threshold = snapping ? SNAP_PX / pxPerSecond : -1;
  const at = (time: number) => origin + time * pxPerSecond;
  const pointIn = (event: { clientX: number; clientY: number }) => {
    const box = lanesRef.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };
  const timeAt = (event: { clientX: number; clientY: number }) =>
    Math.max(0, (pointIn(event).x - origin) / pxPerSecond);
  const laneAt = (event: { clientX: number; clientY: number }) => {
    const { y } = pointIn(event);
    return lanes.find((lane) => y >= lane.top && y < lane.top + lane.height);
  };
  /** The time under the pointer, on a neighbor's edge when it is near one, else on a frame. */
  const snapped = (time: number, base = project, excluding = new Set<string>()) => {
    const hit = snapTo(time, snapTargets(base, engine.currentTime, excluding), threshold);
    return { time: hit ?? frame(time), snapAt: hit };
  };

  const show = (next: Partial<Feedback>) => {
    draggingRef.current = true;
    setFeedback({ ...IDLE, dragging: true, ...next });
  };
  const stop = () => {
    draggingRef.current = false;
    setFeedback(IDLE);
  };

  /** Previews an edit while it is dragged; a place it cannot take keeps the last one it could. */
  const dragEdit = (
    event: ReactPointerEvent,
    step: (dx: number, dy: number, event: PointerEvent) => Step,
    onClick?: () => void,
  ) => {
    let last: Project | null = null;
    let refusal: string | null = null;
    dragPointer(
      event,
      (dx, dy, next, final) => {
        const { result, note, snapAt = null } = step(dx, dy, next);
        const place = { x: next.clientX, y: next.clientY };
        if (result.project) {
          last = result.project;
          refusal = null;
          onPreview(last);
          show({ note: { ...place, text: note, refused: false }, snapAt });
        } else {
          refusal = result.error;
          show({ note: { ...place, text: result.error, refused: true } });
        }
        if (!final) return;
        stop();
        if (last) onCommit(last);
        else if (refusal) onError(refusal);
      },
      onClick,
    );
  };

  const edgeEdit = (base: Project, clip: Clip, edge: TrimEdge, time: number, mode: EdgeMode) =>
    (mode === "ripple" ? rippleTrim : mode === "roll" ? rollTrim : trimClipFlush)(
      base,
      clip.id,
      edge,
      time,
    );

  const choose = (clip: Clip) => {
    if (!selection.clips.has(clip.id)) onSelect(clipSelection([clip.id]));
  };

  const dragClip = (event: ReactPointerEvent, clip: Clip) => {
    const additive = isAdditive(event);
    let chosen: ReadonlySet<string> = selection.clips;
    if (additive) {
      const next = new Set(chosen);
      if (!next.delete(clip.id)) next.add(clip.id);
      chosen = next;
      onSelect(clipSelection(next));
      if (!next.has(clip.id)) return;
    } else if (!chosen.has(clip.id)) {
      chosen = new Set([clip.id]);
      onSelect(clipSelection(chosen));
    }

    const base = project;
    if (event.altKey) {
      dragEdit(event, (dx) => {
        const result = slipClipBy(base, clip.id, (-dx / pxPerSecond) * clip.speed);
        const now = result.project?.clips.find((item) => item.id === clip.id);
        return { result, note: `Shows from ${formatTimecode(now?.source_in ?? 0, frameRate)}` };
      });
      return;
    }
    const moving = withLinked(base, chosen);
    const clips = base.clips.filter((item) => moving.has(item.id));
    const first = Math.min(...clips.map((item) => item.start));
    const last = Math.max(...clips.map(clipEnd));
    const targets = snapTargets(base, engine.currentTime, moving);
    const ordered = tracksOfKind(base, clipTrackKind(clip));
    const from = ordered.findIndex((track) => track.id === clip.track_id);
    dragEdit(
      event,
      (dx, _dy, next) => {
        const wanted = Math.max(dx / pxPerSecond, -first);
        const free = frame(first + wanted) - first;
        const snap = snapBlockDelta(first, last, wanted, targets, threshold);
        const snapAt =
          [first + snap, last + snap].find((edge) =>
            targets.some((target) => Math.abs(target - edge) < 1e-6),
          ) ?? null;
        const over = ordered.findIndex((track) => track.id === laneAt(next)?.track.id);
        const result = moveClipsFlush(base, {
          ids: chosen,
          delta: snapping && snapAt !== null ? snap : free,
          trackShift: over < 0 ? 0 : over - from,
          draggedId: clip.id,
        });
        const now = result.project?.clips.find((item) => item.id === clip.id);
        return { result, note: formatTimecode(now?.start ?? 0, frameRate), snapAt };
      },
      // A click on one of several chosen clips leaves just that one.
      additive ? undefined : () => onSelect(clipSelection([clip.id])),
    );
  };

  const dragEdge = (event: ReactPointerEvent, clip: Clip, edge: TrimEdge) => {
    choose(clip);
    const base = project;
    const mode = event.shiftKey ? "ripple" : edges;
    const start = edge === "start" ? clip.start : clipEnd(clip);
    const excluding = withLinked(base, [clip.id]);
    dragEdit(event, (dx) => {
      const { time, snapAt } = snapped(start + dx / pxPerSecond, base, excluding);
      const result = edgeEdit(base, clip, edge, time, mode);
      const now = result.project?.clips.find((item) => item.id === clip.id) ?? clip;
      const change = signedFrames(now.duration - clip.duration, frameRate);
      return { result, note: `${seconds.format(now.duration)}  ${change}`, snapAt };
    });
  };

  const fadePatch = (clip: Clip, side: "in" | "out", length: number): Partial<Clip> => {
    const other = side === "in" ? clip.fade_out : clip.fade_in;
    const fade = frame(Math.min(Math.max(0, length), clip.duration - other));
    return side === "in" ? { fade_in: fade } : { fade_out: fade };
  };
  const dragFade = (event: ReactPointerEvent, clip: Clip, side: "in" | "out") => {
    choose(clip);
    const base = project;
    const before = side === "in" ? clip.fade_in : clip.fade_out;
    dragEdit(event, (dx) => {
      const patch = fadePatch(clip, side, before + (side === "in" ? dx : -dx) / pxPerSecond);
      const length = patch.fade_in ?? patch.fade_out ?? 0;
      return {
        result: updateClip(base, clip.id, patch),
        note: `Fade ${side} ${seconds.format(length)}`,
      };
    });
  };

  const gainPatch = (clip: Clip, wanted: number) => {
    const middle = clipValueAt(clip, "gain", clip.start + clip.duration / 2);
    const gain = Math.min(MAX_GAIN, Math.max(0, wanted));
    return { gain, patch: shiftGain(clip, gain - middle, MAX_GAIN) };
  };
  const dragVolume = (event: ReactPointerEvent, clip: Clip) => {
    choose(clip);
    const base = project;
    const height = lanes.find(({ track }) => track.id === clip.track_id)?.height ?? 1;
    const before = clipValueAt(clip, "gain", clip.start + clip.duration / 2);
    dragEdit(event, (_dx, dy) => {
      const wanted = before - (dy / height) * MAX_GAIN;
      const { gain, patch } = gainPatch(
        clip,
        Math.abs(wanted - 1) < USUAL_GAIN_WITHIN ? 1 : wanted,
      );
      return { result: updateClip(base, clip.id, patch), note: `Volume ${percent.format(gain)}` };
    });
  };

  const keyTime = (clip: Clip, time: number) =>
    Math.min(clipEnd(clip), Math.max(clip.start, frame(time)));
  const dragKeyframe = (event: ReactPointerEvent, clip: Clip, from: number) => {
    choose(clip);
    const base = project;
    dragEdit(
      event,
      (dx) => {
        const to = keyTime(clip, from + dx / pxPerSecond);
        const { keyframes } = moveKeyframes(clip, from, to);
        return {
          result: updateClip(base, clip.id, { keyframes }),
          note: formatTimecode(to, frameRate),
        };
      },
      () => onSeek(from),
    );
  };

  const dragDissolve = (event: ReactPointerEvent, id: string, edge: string | undefined) => {
    onSelect({ ...NOTHING_SELECTED, transitionId: id });
    const dissolve = project.transitions.find((item) => item.id === id);
    if (!dissolve || !edge) {
      event.stopPropagation();
      return;
    }
    const base = project;
    const before = transitionOverlap(base, dissolve);
    dragEdit(event, (dx) => {
      const wanted = frame(before + (edge === "start" ? -dx : dx) / pxPerSecond);
      const result = setDissolveDuration(base, id, Math.max(MIN_CLIP_SECONDS, wanted));
      const now = result.project ? transitionOverlap(result.project, dissolve) : 0;
      return { result, note: `Dissolve ${seconds.format(now)}` };
    });
  };

  const dragRange = (event: ReactPointerEvent) => {
    const { time: anchor } = snapped(timeAt(event));
    dragPointer(
      event,
      (_dx, _dy, next, final) => {
        const { time, snapAt } = snapped(timeAt(next));
        const marked = { start: Math.min(anchor, time), end: Math.max(anchor, time) };
        const length = marked.end - marked.start;
        onRange(length > EPSILON ? marked : null);
        const place = { x: next.clientX, y: next.clientY };
        if (final) stop();
        else show({ note: { ...place, text: seconds.format(length), refused: false }, snapAt });
      },
      () => onRange(null),
    );
  };

  /** A press on empty track: a click goes there and chooses its gap, a drag chooses clips. */
  const pressEmpty = (event: ReactPointerEvent) => {
    const kept = isAdditive(event) ? selection.clips : new Set<string>();
    const from = pointIn(event);
    const lane = laneAt(event);
    const time = timeAt(event);
    dragPointer(
      event,
      (dx, dy, _next, final) => {
        const marquee = {
          left: Math.min(from.x, from.x + dx),
          top: Math.min(from.y, from.y + dy),
          width: Math.abs(dx),
          height: Math.abs(dy),
        };
        const ids = new Set(kept);
        for (const { track, top, height } of lanes) {
          if (top >= marquee.top + marquee.height || top + height <= marquee.top) continue;
          for (const clip of project.clips) {
            if (clip.track_id !== track.id) continue;
            const inside =
              at(clipEnd(clip)) > marquee.left && at(clip.start) < marquee.left + marquee.width;
            if (inside) ids.add(clip.id);
          }
        }
        onSelect(clipSelection(ids));
        if (final) stop();
        else show({ marquee });
      },
      () => {
        const gap = lane ? gapAt(project, lane.track.id, time) : null;
        onSelect({ ...NOTHING_SELECTED, gap });
        onSeek(frame(time));
      },
    );
  };

  const partsOf = (target: EventTarget) => {
    const element = target as HTMLElement;
    const id = element.closest<HTMLElement>("[data-clip]")?.dataset.clip;
    return {
      part: element.dataset,
      clip: project.clips.find((item) => item.id === id),
      dissolve: element.closest<HTMLElement>("[data-dissolve]")?.dataset.dissolve,
    };
  };

  const onLanesPointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    hideBlade();
    const { part, clip, dissolve } = partsOf(event.target);
    if (tool === "range") return dragRange(event);
    if (tool === "blade") {
      event.preventDefault();
      if (!clip) return;
      const hit = snapTo(timeAt(event), [engine.currentTime], threshold);
      const result = splitClips(project, frame(hit ?? timeAt(event)), [clip.id]);
      if (result.project) onCommit(result.project);
      else onError(result.error);
      return;
    }
    if (dissolve) return dragDissolve(event, dissolve, part.dissolveEdge);
    if (!clip) return pressEmpty(event);
    if (part.edge) return dragEdge(event, clip, part.edge as TrimEdge);
    if (part.fade) return dragFade(event, clip, part.fade as "in" | "out");
    if (part.key) return dragKeyframe(event, clip, Number(part.key));
    if (part.volume !== undefined) return dragVolume(event, clip);
    dragClip(event, clip);
  };

  /** Handles of a chosen clip answer the arrow keys, a frame or a step at a time. */
  const onLanesKeyDown = (event: ReactKeyboardEvent) => {
    const { part, clip } = partsOf(event.target);
    if (!clip) return;
    const across = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const up = { ArrowDown: -1, ArrowUp: 1 }[event.key];
    const frames = ((across ?? 0) * (event.shiftKey ? 10 : 1)) / frameRate;
    let result: EditResult | null = null;
    if (part.edge && across) {
      const edge = part.edge as TrimEdge;
      const time = (edge === "start" ? clip.start : clipEnd(clip)) + frames;
      result = edgeEdit(project, clip, edge, frame(time), edges);
    } else if (part.fade && across) {
      const side = part.fade as "in" | "out";
      const length = side === "in" ? clip.fade_in + frames : clip.fade_out - frames;
      result = updateClip(project, clip.id, fadePatch(clip, side, length));
    } else if (part.key && across) {
      const from = Number(part.key);
      const { keyframes } = moveKeyframes(clip, from, keyTime(clip, from + frames));
      result = updateClip(project, clip.id, { keyframes });
    } else if (part.volume !== undefined && up) {
      const middle = clipValueAt(clip, "gain", clip.start + clip.duration / 2);
      result = updateClip(project, clip.id, gainPatch(clip, middle + up * GAIN_KEY_STEP).patch);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (part.key) onSeek(Number(part.key));
      else if (event.shiftKey) {
        const next = new Set(selection.clips);
        if (!next.delete(clip.id)) next.add(clip.id);
        onSelect(clipSelection(next));
      } else onSelect(clipSelection([clip.id]));
      return;
    }
    if (!result) return;
    event.preventDefault();
    if (result.project) onCommit(result.project);
    else onError(result.error);
  };

  const onRulerPointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-range-clear]")) {
      event.preventDefault();
      onRange(null);
      return;
    }
    const markerId = target.closest<HTMLElement>("[data-marker]")?.dataset.marker;
    const marker = project.markers.find((item) => item.id === markerId);
    if (marker) {
      const base = project;
      const others = { ...base, markers: base.markers.filter((item) => item !== marker) };
      onSeek(marker.time);
      dragEdit(event, (dx) => {
        const { time, snapAt } = snapped(marker.time + dx / pxPerSecond, others);
        return {
          result: updateMarker(base, marker.id, { time }),
          note: formatTimecode(time, frameRate),
          snapAt,
        };
      });
      return;
    }
    const edge = target.dataset.rangeEdge;
    if (edge && range) {
      const before = range;
      dragPointer(event, (dx, _dy, next, final) => {
        const by = dx / pxPerSecond;
        const { time, snapAt } = snapped((edge === "start" ? before.start : before.end) + by);
        const marked =
          edge === "start"
            ? { ...before, start: Math.min(time, before.end - MIN_CLIP_SECONDS) }
            : { ...before, end: Math.max(time, before.start + MIN_CLIP_SECONDS) };
        onRange(marked);
        const text = seconds.format(marked.end - marked.start);
        if (final) stop();
        else show({ note: { x: next.clientX, y: next.clientY, text, refused: false }, snapAt });
      });
      return;
    }
    if (event.shiftKey || tool === "range") return dragRange(event);
    const scrub = (next: { clientX: number; clientY: number }) => {
      const time = timeAt(next);
      const marks = project.markers.map((item) => item.time);
      onScrub(snapTo(time, marks, threshold) ?? frame(time));
    };
    scrub(event);
    draggingRef.current = true;
    dragPointer(
      event,
      (_dx, _dy, next, final) => {
        scrub(next);
        if (final) draggingRef.current = false;
      },
      () => (draggingRef.current = false),
    );
  };

  /** The blade's cut line, drawn over the lane under the pointer without a React render. */
  const showBlade = (event: ReactPointerEvent) => {
    const line = bladeRef.current;
    if (!line || tool !== "blade") return;
    const lane = laneAt(event);
    if (!lane) return hideBlade();
    const time = timeAt(event);
    line.style.display = "block";
    line.style.top = `${lane.top}px`;
    line.style.height = `${lane.height}px`;
    line.style.left = `${at(snapTo(time, [engine.currentTime], threshold) ?? frame(time))}px`;
  };
  const hideBlade = () => {
    if (bladeRef.current) bladeRef.current.style.display = "none";
  };

  const onContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    const { clip } = partsOf(event.target);
    const place = { x: event.clientX, y: event.clientY };
    if (clip) {
      choose(clip);
      onMenu({ ...place, on: "clip" });
      return;
    }
    const time = timeAt(event);
    const lane = laneAt(event);
    const gap = lane ? gapAt(project, lane.track.id, time) : null;
    onSelect({ ...NOTHING_SELECTED, gap });
    onSeek(frame(time));
    onMenu({ ...place, on: gap ? "gap" : "empty" });
  };

  const onDragOver = (event: ReactDragEvent) => {
    if (!event.dataTransfer.types.includes(SOURCE_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    const lane = laneAt(event);
    if (!lane) return setGhost(null);
    const files = draggedSources();
    const start = snapped(timeAt(event)).time;
    const duration = files.reduce((sum, file) => sum + (file.duration ?? STILL_SECONDS), 0);
    const kind = files[0]?.kind === "audio" ? "audio" : "video";
    const next = {
      trackId: lane.track.id,
      start,
      duration,
      refused: lane.track.locked || (files.length > 0 && kind !== lane.track.kind),
    };
    // Told from the latest one: a leave and an over can come before the next frame.
    setGhost((last) =>
      last?.trackId === next.trackId && last.start === next.start && last.refused === next.refused
        ? last
        : next,
    );
  };
  const onDrop = (event: ReactDragEvent) => {
    setGhost(null);
    const paths = readDroppedPaths(event.dataTransfer);
    if (paths.length === 0) return;
    event.preventDefault();
    const lane = laneAt(event);
    if (lane) onDropSources(paths, snapped(timeAt(event)).time, lane.track.id);
    else onError("Drop the file on a track.");
  };

  /** Drags a whole track up or down among the tracks of its kind. */
  const dragTrack = (event: ReactPointerEvent<HTMLElement>, trackId: string) => {
    const height = event.currentTarget.offsetHeight || 1;
    let current = project;
    let steps = 0;
    dragPointer(event, (_dx, dy, _next, final) => {
      const wanted = Math.round(dy / height);
      while (steps !== wanted) {
        const direction = wanted > steps ? 1 : -1;
        const result = moveTrack(current, trackId, direction);
        if (!result.project) break;
        current = result.project;
        steps += direction;
      }
      if (final) onCommit(current);
      else onPreview(current);
    });
  };

  return {
    feedback,
    ghost,
    /** Read by the view, which must not run after the playhead during a drag. */
    draggingRef,
    dragTrack,
    onRulerPointerDown,
    lanesProps: {
      onPointerDown: onLanesPointerDown,
      onPointerMove: showBlade,
      onPointerLeave: hideBlade,
      onKeyDown: onLanesKeyDown,
      onContextMenu,
      onDragOver,
      onDragLeave: (event: ReactDragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setGhost(null);
      },
      onDrop,
    },
  };
}
