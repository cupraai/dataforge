import { formatTimecode } from "@/entities/edit/timecode";
import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { filmstripUrl } from "@/entities/project/api/videoProjects";
import type { SourceRange } from "@/workspaces/timeline/lib/sourceMonitor";
import { MIN_CLIP_SECONDS, snapToFrame } from "@/workspaces/timeline/lib/timeline";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import { galleryItemWaveformUrl, mediaCacheKey } from "@/entities/asset/model/thumbnail";
import { useElementWidth } from "@/shared/hooks/useElementWidth";
import type { GalleryItem } from "@/shared/types";

const FRAME_HEIGHT = 48;
/** About one picture's width in the strip; the server draws at most sixteen at once. */
const FRAME_PX = 54;
const MAX_FRAMES = 16;

/** The file itself under its picture, with the part to use between two handles. */
export function SourceStrip({
  item,
  audio,
  duration,
  time,
  frameRate,
  range,
  onRange,
  onSeek,
}: {
  item: GalleryItem;
  audio: boolean;
  duration: number;
  time: number;
  frameRate: number;
  range: SourceRange;
  onRange: (range: SourceRange) => void;
  onSeek: (time: number) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(boxRef);
  const known = duration > 0;
  const lastFrame = Math.max(1, Math.ceil(duration * frameRate - 1e-6));
  const end = range.end ?? duration;
  const share = (seconds: number) => `${known ? (seconds / duration) * 100 : 0}%`;
  const frames = Math.min(MAX_FRAMES, Math.max(4, Math.round(width / FRAME_PX)));

  /** Moves one end of the part to use, and shows the file there. */
  const setEdge = (edge: "start" | "end", seconds: number) => {
    const at = snapToFrame(seconds, frameRate);
    const next =
      edge === "start"
        ? { start: Math.min(at, end - MIN_CLIP_SECONDS), end: range.end }
        : {
            start: range.start,
            end: at >= duration ? null : Math.max(range.start + MIN_CLIP_SECONDS, at),
          };
    onRange(next);
    onSeek(edge === "start" ? next.start : (next.end ?? duration));
  };
  const handle = (edge: "start" | "end") => {
    const value = edge === "start" ? range.start : end;
    return {
      className: `video-editor__cut-handle video-editor__cut-handle--${edge}`,
      style: { left: share(value) },
      role: "slider" as const,
      tabIndex: 0,
      "aria-label": edge === "start" ? "Start of the part to use" : "End of the part to use",
      "aria-valuemin": 0,
      "aria-valuemax": lastFrame,
      "aria-valuenow": Math.round(value * frameRate),
      "aria-valuetext": formatTimecode(value, frameRate),
      onPointerDown: (event: PointerEvent<HTMLSpanElement>) => {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove: (event: PointerEvent<HTMLSpanElement>) => {
        const box = boxRef.current?.getBoundingClientRect();
        if (!box || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const at = ((event.clientX - box.left) / Math.max(1, box.width)) * duration;
        setEdge(edge, Math.min(duration, Math.max(0, at)));
      },
      onKeyDown: (event: KeyboardEvent<HTMLSpanElement>) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const count = event.shiftKey ? Math.round(frameRate) : 1;
        setEdge(edge, Math.min(duration, Math.max(0, value + (step * count) / frameRate)));
      },
    };
  };

  return (
    <div ref={boxRef} className="video-editor__strip video-editor__strip--file">
      <span className="video-editor__strip-film">
        {audio ? (
          <AudioWaveform
            src={galleryItemWaveformUrl(item.file)}
            className="video-editor__strip-wave"
          />
        ) : (
          known &&
          width > 0 && (
            <img
              src={filmstripUrl(
                item.file.path,
                0,
                duration,
                frames,
                FRAME_HEIGHT,
                mediaCacheKey(item.file.modified_at, item.file.size) ?? "",
              )}
              alt=""
              draggable={false}
            />
          )
        )}
      </span>
      <span
        className="video-editor__cut-out"
        style={{ left: 0, width: share(range.start) }}
        aria-hidden="true"
      />
      <span
        className="video-editor__cut-out"
        style={{ left: share(end), right: 0 }}
        aria-hidden="true"
      />
      <span
        className="video-editor__cut-kept"
        style={{ left: share(range.start), width: share(end - range.start) }}
        aria-hidden="true"
      />
      <input
        type="range"
        className="video-editor__strip-input"
        min={0}
        max={lastFrame}
        step={1}
        value={Math.min(lastFrame, Math.round(time * frameRate))}
        disabled={!known}
        aria-label="Source position"
        aria-valuetext={formatTimecode(time, frameRate)}
        onChange={(event) => onSeek(Number(event.target.value) / frameRate)}
      />
      {known && (
        <>
          <span {...handle("start")} />
          <span {...handle("end")} />
          <span
            className="video-editor__strip-head"
            style={{ left: share(time) }}
            aria-hidden="true"
          />
        </>
      )}
    </div>
  );
}
