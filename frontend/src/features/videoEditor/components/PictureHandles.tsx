import {
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { placement } from "@/features/videoEditor/lib/composition";
import { transformAt } from "@/features/videoEditor/lib/keyframes";
import type { CanvasPoint } from "@/features/videoEditor/lib/pictureHit";
import { dragPointer } from "@/features/videoEditor/lib/pointerDrag";
import { useTitleBox } from "@/features/videoEditor/lib/titleBox";
import type { Clip, Project } from "@/features/videoEditor/lib/timeline";
import type { VideoProjectTitle } from "@/shared/types";

/** Within this many screen pixels of the middle, a dragged picture snaps to it. */
const SNAP_PX = 7;
/** How near a quarter turn the knob snaps to it, in degrees. */
const SNAP_DEGREES = 3;
const NUDGE = 0.01;
const CORNERS = ["nw", "ne", "sw", "se"] as const;

type Transform = Clip["transform"];

interface PictureHandlesProps {
  clip: Clip;
  project: Project;
  /** Screen pixels for each of the canvas's. */
  scale: number;
  /** The playhead: a keyframed clip is drawn, and dragged, where it is then. */
  time: number;
  onTransform: (next: Transform, final: boolean) => void;
  onTitle: (patch: Partial<VideoProjectTitle>, final: boolean) => void;
  /** A click that moved nothing, so what lies over or under the clip can be chosen. */
  onPick: (point: CanvasPoint) => void;
  onEditText: () => void;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Which of the canvas's middle lines a dragged picture sits on. */
function MiddleLines({ x, y }: { x: boolean; y: boolean }) {
  return (
    <>
      {x && <span className="video-editor__middle video-editor__middle--x" aria-hidden="true" />}
      {y && <span className="video-editor__middle video-editor__middle--y" aria-hidden="true" />}
    </>
  );
}

const ARROWS: Partial<Record<string, readonly [x: number, y: number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** An arrow key's direction; the key is taken, so it does not also move the playhead. */
function arrowOf(event: ReactKeyboardEvent): readonly [x: number, y: number] | undefined {
  const arrow = ARROWS[event.key];
  if (arrow) {
    event.preventDefault();
    event.stopPropagation();
  }
  return arrow;
}

/** Move the clip by its middle, size it from a corner and turn it by the knob. */
export function PictureHandles(props: PictureHandlesProps) {
  const { title } = props.clip;
  return title ? <TitleHandles {...props} title={title} /> : <LayerHandles {...props} />;
}

/** Where the clip's layer is on the screen, as its box is drawn. */
function layerBox(project: Project, clip: Clip, time: number, scale: number) {
  const place = placement(project, clip, time);
  const width = place.width * scale;
  const height = place.height * scale;
  return {
    left: place.centerX * scale - width / 2,
    top: place.centerY * scale - height / 2,
    width,
    height,
    transform: `rotate(${place.rotation}deg)`,
  };
}

/** The middle of the box a handle belongs to, on the screen. */
function middleOf(element: Element): { x: number; y: number } {
  const box = element.parentElement?.getBoundingClientRect();
  return box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: 0, y: 0 };
}

function pointOnCanvas(event: { clientX: number; clientY: number }, element: Element): CanvasPoint {
  const box = element.closest(".video-editor__canvas-box")?.getBoundingClientRect();
  return {
    x: (event.clientX - (box?.left ?? 0)) / Math.max(1, box?.width ?? 1),
    y: (event.clientY - (box?.top ?? 0)) / Math.max(1, box?.height ?? 1),
  };
}

function LayerHandles({ clip, project, scale, time, onTransform, onPick }: PictureHandlesProps) {
  const [middle, setMiddle] = useState({ x: false, y: false });
  const now = transformAt(clip, time);

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const point = pointOnCanvas(event, event.currentTarget);
    const snap = { x: SNAP_PX / scale / project.width, y: SNAP_PX / scale / project.height };
    dragPointer(
      event,
      (dx, dy, _event, final) => {
        const x = clamp(now.x + dx / scale / project.width, -2, 2);
        const y = clamp(now.y + dy / scale / project.height, -2, 2);
        const on = { x: Math.abs(x) < snap.x, y: Math.abs(y) < snap.y };
        setMiddle(final ? { x: false, y: false } : on);
        onTransform({ ...now, x: on.x ? 0 : x, y: on.y ? 0 : y }, final);
      },
      () => onPick(point),
    );
  };
  const size = (event: ReactPointerEvent<HTMLElement>) => {
    const center = middleOf(event.currentTarget);
    const before = Math.hypot(event.clientX - center.x, event.clientY - center.y);
    dragPointer(event, (_dx, _dy, next, final) => {
      const after = Math.hypot(next.clientX - center.x, next.clientY - center.y);
      const grown = now.scale * (after / Math.max(before, 1));
      onTransform({ ...now, scale: clamp(grown, 0.05, 8) }, final);
    });
  };
  const turn = (event: ReactPointerEvent<HTMLElement>) => {
    const center = middleOf(event.currentTarget);
    const angle = (at: { clientX: number; clientY: number }) =>
      (Math.atan2(at.clientY - center.y, at.clientX - center.x) * 180) / Math.PI;
    const from = angle(event);
    dragPointer(event, (_dx, _dy, next, final) => {
      const free = now.rotation + angle(next) - from;
      const quarter = Math.round(free / 90) * 90;
      const turned = Math.abs(free - quarter) < SNAP_DEGREES ? quarter : Math.round(free);
      // Kept within half a turn either way, as the inspector's slider shows it.
      onTransform({ ...now, rotation: ((((turned + 180) % 360) + 360) % 360) - 180 }, final);
    });
  };

  return (
    <>
      <MiddleLines {...middle} />
      <div className="video-editor__handles" style={layerBox(project, clip, time, scale)}>
        <button
          type="button"
          className="video-editor__handle-move"
          aria-label="Position. The arrow keys move the picture"
          onPointerDown={move}
          onKeyDown={(event) => {
            const arrow = arrowOf(event);
            if (!arrow) return;
            const by = NUDGE * (event.shiftKey ? 5 : 1);
            onTransform(
              {
                ...now,
                x: clamp(now.x + arrow[0] * by, -2, 2),
                y: clamp(now.y + arrow[1] * by, -2, 2),
              },
              true,
            );
          }}
        />
        {CORNERS.map((corner) => (
          <span
            key={corner}
            className={`video-editor__handle video-editor__handle--${corner}`}
            onPointerDown={size}
            {...(corner === "se" && {
              role: "slider",
              tabIndex: 0,
              "aria-label": "Size of the picture",
              "aria-valuemin": 5,
              "aria-valuemax": 800,
              "aria-valuenow": Math.round(now.scale * 100),
              onKeyDown: (event: ReactKeyboardEvent) => {
                const arrow = arrowOf(event);
                if (!arrow) return;
                const by = (arrow[0] - arrow[1]) * NUDGE * (event.shiftKey ? 10 : 1);
                onTransform({ ...now, scale: clamp(now.scale + by, 0.05, 8) }, true);
              },
            })}
          />
        ))}
        <span
          className="video-editor__handle video-editor__handle--turn"
          role="slider"
          tabIndex={0}
          aria-label="Turn the picture"
          aria-valuemin={-180}
          aria-valuemax={180}
          aria-valuenow={Math.round(now.rotation)}
          aria-valuetext={`${Math.round(now.rotation)}°`}
          onPointerDown={turn}
          onKeyDown={(event) => {
            const arrow = arrowOf(event);
            if (!arrow) return;
            const by = (arrow[0] - arrow[1]) * (event.shiftKey ? 15 : 1);
            onTransform({ ...now, rotation: clamp(now.rotation + by, -180, 180) }, true);
          }}
        />
      </div>
    </>
  );
}

function TitleHandles({
  clip,
  project,
  scale,
  time,
  title,
  onTitle,
  onPick,
  onEditText,
}: PictureHandlesProps & { title: VideoProjectTitle }) {
  const [middle, setMiddle] = useState({ x: false, y: false });
  const box = useTitleBox(title, project.width / project.height);
  const layer = layerBox(project, clip, time, scale);
  const turned = (placement(project, clip, time).rotation * Math.PI) / 180;

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const point = pointOnCanvas(event, event.currentTarget);
    dragPointer(
      event,
      (dx, dy, _event, final) => {
        // Along the title's own axes, however its layer is turned.
        const across = dx * Math.cos(turned) + dy * Math.sin(turned);
        const down = dy * Math.cos(turned) - dx * Math.sin(turned);
        const x = clamp(title.x + across / layer.width, 0, 1);
        const y = clamp(title.y + down / layer.height, 0, 1);
        const on = {
          x: Math.abs(x - 0.5) < SNAP_PX / layer.width,
          y: Math.abs(y - 0.5) < SNAP_PX / layer.height,
        };
        setMiddle(final ? { x: false, y: false } : on);
        onTitle({ x: on.x ? 0.5 : x, y: on.y ? 0.5 : y }, final);
      },
      () => onPick(point),
    );
  };
  const size = (event: ReactPointerEvent<HTMLElement>) => {
    const center = middleOf(event.currentTarget);
    const before = Math.hypot(event.clientX - center.x, event.clientY - center.y);
    dragPointer(event, (_dx, _dy, next, final) => {
      const after = Math.hypot(next.clientX - center.x, next.clientY - center.y);
      const grown = title.size * (after / Math.max(before, 1));
      onTitle({ size: Number(clamp(grown, 0.02, 0.5).toFixed(3)) }, final);
    });
  };

  return (
    <>
      <MiddleLines {...middle} />
      <div className="video-editor__title-layer" style={layer}>
        <div
          className="video-editor__handles video-editor__handles--title"
          style={{
            left: `${(title.x + box.left) * 100}%`,
            top: `${(title.y + box.top) * 100}%`,
            width: `${(box.right - box.left) * 100}%`,
            height: `${(box.bottom - box.top) * 100}%`,
          }}
        >
          <button
            type="button"
            className="video-editor__handle-move"
            aria-label="Position. The arrow keys move the title, Enter edits its text"
            onPointerDown={move}
            onDoubleClick={onEditText}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onEditText();
                return;
              }
              const arrow = arrowOf(event);
              if (!arrow) return;
              const by = NUDGE * (event.shiftKey ? 5 : 1);
              onTitle(
                {
                  x: clamp(title.x + arrow[0] * by, 0, 1),
                  y: clamp(title.y + arrow[1] * by, 0, 1),
                },
                true,
              );
            }}
          />
          {CORNERS.map((corner) => (
            <span
              key={corner}
              className={`video-editor__handle video-editor__handle--${corner}`}
              onPointerDown={size}
              aria-hidden="true"
            />
          ))}
        </div>
      </div>
    </>
  );
}
