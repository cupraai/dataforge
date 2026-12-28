import { formatTimecode } from "@/entities/edit/timecode";
import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { canvasToken, useCanvasTheme } from "@/workspaces/timeline/hooks/useCanvasTheme";
import { usePlayheadTime } from "@/workspaces/timeline/hooks/usePlayhead";
import { dragPointer } from "@/workspaces/timeline/lib/pointerDrag";
import type { PreviewEngine } from "@/workspaces/timeline/lib/previewEngine";
import type { TimelineViewStore } from "@/workspaces/timeline/lib/timelineView";
import { projectDuration, type Project, type TimeRange } from "@/workspaces/timeline/lib/timeline";
import { useElementWidth } from "@/shared/hooks/useElementWidth";

/** The shortest stretch the timeline is zoomed to from here. */
const SHORTEST_VIEW_SECONDS = 0.5;

/** Every clip as a bar in its track's row, drawn once per change and not per frame. */
function drawClips(canvas: HTMLCanvasElement, project: Project, duration: number) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const colors = {
    video: canvasToken(canvas, "--tick"),
    image: canvasToken(canvas, "--tick"),
    audio: canvasToken(canvas, "--clip-audio"),
    title: canvasToken(canvas, "--clip-title"),
  };
  const row = height / project.tracks.length;
  project.tracks.forEach((track, index) => {
    context.globalAlpha = track.hidden || track.muted ? 0.3 : 0.85;
    for (const clip of project.clips) {
      if (clip.track_id !== track.id) continue;
      context.fillStyle = colors[clip.kind];
      const left = Math.round((clip.start / duration) * width);
      const right = Math.round(((clip.start + clip.duration) / duration) * width);
      context.fillRect(
        left,
        Math.round(index * row) + 1,
        Math.max(1, right - left - 1),
        Math.max(2, Math.floor(row) - 2),
      );
    }
  });
}

/** The whole project under the picture: go anywhere, and see or change what the timeline shows. */
export function ProjectStrip({
  engine,
  project,
  range,
  view,
  onSeek,
  onView,
}: {
  engine: PreviewEngine;
  project: Project;
  range: TimeRange | null;
  view: TimelineViewStore;
  onSeek: (time: number) => void;
  onView: (span: TimeRange) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLSpanElement>(null);
  const width = useElementWidth(boxRef);
  const theme = useCanvasTheme();
  const time = usePlayheadTime(engine);
  const shown = useSyncExternalStore(view.subscribe, view.get);
  const duration = projectDuration(project);
  const empty = duration <= 0;
  // Counts frames, so the last slot always means the very end, even off the frame grid.
  const lastFrame = Math.max(1, Math.ceil(duration * project.frame_rate - 1e-6));
  const frame = time >= duration - 1e-6 ? lastFrame : Math.round(time * project.frame_rate);

  const { clips, tracks } = project;
  useEffect(() => {
    if (canvasRef.current && width > 0) {
      drawClips(canvasRef.current, { clips, tracks } as Project, Math.max(duration, 1e-3));
    }
  }, [clips, duration, theme, tracks, width]);

  // The line follows the clock without React.
  useEffect(() => {
    const move = (at: number) => {
      const place = duration > 0 ? Math.min(1, at / duration) : 0;
      headRef.current?.style.setProperty("--at", String(place));
    };
    move(engine.currentTime);
    return engine.subscribe(move);
  }, [duration, engine]);

  const share = (seconds: number) => `${Math.min(1, Math.max(0, seconds / duration)) * 100}%`;
  const span = (from: number, to: number) => ({
    left: share(from),
    width: `calc(${share(to)} - ${share(from)})`,
  });
  const start = Math.max(0, shown.start);
  const end = Math.min(duration, shown.end);
  const partly = !empty && end > start && (start > 0.05 || end < duration - 0.05);

  const dragEdge = (edge: "start" | "end") => (event: ReactPointerEvent<HTMLSpanElement>) => {
    const wide = Math.max(1, boxRef.current?.clientWidth ?? 1);
    dragPointer(event, (dx) => {
      const by = (dx / wide) * duration;
      onView(
        edge === "start"
          ? { start: Math.max(0, Math.min(end - SHORTEST_VIEW_SECONDS, start + by)), end }
          : { start, end: Math.min(duration, Math.max(start + SHORTEST_VIEW_SECONDS, end + by)) },
      );
    });
  };

  return (
    <div ref={boxRef} className="video-editor__strip">
      <canvas ref={canvasRef} className="video-editor__strip-clips" aria-hidden="true" />
      {!empty && range && range.end > range.start && (
        <span
          className="video-editor__strip-range"
          style={span(range.start, range.end)}
          aria-hidden="true"
        />
      )}
      {partly && (
        <span className="video-editor__strip-view" style={span(start, end)} aria-hidden="true" />
      )}
      {!empty &&
        project.markers.map((marker) => (
          <span
            key={marker.id}
            className="video-editor__strip-marker"
            style={{ left: share(marker.time) }}
            aria-hidden="true"
          />
        ))}
      <input
        type="range"
        className="video-editor__strip-input"
        min={0}
        max={lastFrame}
        step={1}
        // Empty until there is media: with none, the playhead counts as already at the end.
        value={empty ? 0 : frame}
        disabled={empty}
        aria-label="Playhead"
        aria-valuetext={formatTimecode(time, project.frame_rate)}
        onChange={(event) => onSeek(Number(event.target.value) / project.frame_rate)}
      />
      {partly &&
        (["start", "end"] as const).map((edge) => (
          <span
            key={edge}
            className="video-editor__strip-edge"
            style={{ left: share(edge === "start" ? start : end) }}
            onPointerDown={dragEdge(edge)}
            aria-hidden="true"
          />
        ))}
      {!empty && <span ref={headRef} className="video-editor__strip-head" aria-hidden="true" />}
    </div>
  );
}
