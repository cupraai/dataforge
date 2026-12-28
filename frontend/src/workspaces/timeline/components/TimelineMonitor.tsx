import { formatTimecode } from "@/entities/edit/timecode";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import {
  useEnginePlaying,
  usePlaybackRate,
  usePlayheadTime,
  usePreviewFidelity,
} from "@/workspaces/timeline/hooks/usePlayhead";
import type { MonitorView, PictureZoom } from "@/workspaces/timeline/hooks/useMonitorView";
import { pictureTime, wholeFileBox } from "@/workspaces/timeline/lib/composition";
import { transformAt } from "@/workspaces/timeline/lib/keyframes";
import { clipAtPoint } from "@/workspaces/timeline/lib/pictureHit";
import { MAX_ADJUST_WIDTH, type PreviewEngine } from "@/workspaces/timeline/lib/previewEngine";
import { formatClockSeconds } from "@/entities/edit/timecode";
import {
  clipEnd,
  projectDuration,
  snapToFrame,
  sourceById,
  trackById,
  type Clip,
  type Project,
  type TimeRange,
} from "@/workspaces/timeline/lib/timeline";
import type { TimelineViewStore } from "@/workspaces/timeline/lib/timelineView";
import { titleBox } from "@/workspaces/timeline/lib/titleBox";
import { formatApiError } from "@/shared/api/http";
import { useChanged } from "@/shared/hooks/useChanged";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconChartBar,
  iconChevronsUpDown,
  iconColumns2,
  iconImageDown,
  iconLoader2,
  iconMaximize2,
  iconMinimize2,
  iconPause,
  iconPlay,
  iconRepeat,
  iconScan,
  iconSkipBack,
  iconSkipForward,
  iconStepBack,
  iconStepForward,
  iconTriangleAlert,
} from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import type { VideoProjectTitle } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem } from "@/shared/ui/Menu";
import { Tooltip } from "@/shared/ui/Tooltip";
import { CropStage } from "./CropStage";
import type { ClipEdit } from "./InspectorParts";
import { PictureHandles } from "./PictureHandles";
import { PreviewScopes } from "./PreviewScopes";
import { ProjectStrip } from "./ProjectStrip";
import { ReferenceWipe } from "./ReferenceWipe";
import { RenderedFrame, type RenderedFrameState } from "./RenderedFrame";
import { TimecodeField } from "@/entities/edit/ui/TimecodeField";
import { ToolButton } from "./ToolButton";

export interface TimelineMonitorHandle {
  /** Puts the live picture back; false when the export's frame was not shown. */
  closeFrame: () => boolean;
}

interface TimelineMonitorProps {
  ref?: Ref<TimelineMonitorHandle>;
  engine: PreviewEngine;
  project: Project;
  view: MonitorView;
  onView: (patch: Partial<MonitorView>) => void;
  guides: boolean;
  onGuides: () => void;
  /** The one chosen clip that has a picture, whose handles are drawn on it. */
  clip: Clip | null;
  /** Colors and effects are judged on the bare picture, so their tabs hide the handles. */
  handles: boolean;
  range: TimeRange | null;
  timelineView: TimelineViewStore;
  onShowSpan: (span: TimeRange) => void;
  onJump: (direction: -1 | 1) => void;
  onPick: (clip: Clip | null) => void;
  onTransform: (clip: Clip, next: Clip["transform"], final: boolean) => void;
  onTitle: (clip: Clip, patch: Partial<VideoProjectTitle>, final: boolean) => void;
  onEdit: ClipEdit;
  onEditText: () => void;
  onError: (text: string) => void;
  /** The export renderer's picture of the frame at ``time``, at the project's full size. */
  renderFrame: (time: number) => Promise<Blob>;
  /** Offered while nothing is on the timeline. */
  emptyAction: ReactNode;
}

const ZOOMS: readonly { value: PictureZoom; label: string }[] = [
  { value: "fit", label: "Fit" },
  { value: 1, label: "100%" },
  { value: 2, label: "200%" },
];

interface Size {
  width: number;
  height: number;
}

/** A file shown smaller than this is cropped at the size of the monitor instead. */
const SMALLEST_CROP_PX = { width: 160, height: 90 };

/** The picture at the playhead with what can be done on it, the strip, and the row that plays. */
export function TimelineMonitor({
  ref,
  engine,
  project,
  view,
  onView,
  guides,
  onGuides,
  clip,
  handles,
  range,
  timelineView,
  onShowSpan,
  onJump,
  onPick,
  onTransform,
  onTitle,
  onEdit,
  onEditText,
  onError,
  renderFrame,
  emptyAction,
}: TimelineMonitorProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState<Size>({ width: 0, height: 0 });
  const [drawn, setDrawn] = useState<Size>({ width: 0, height: 0 });
  const [frame, setFrame] = useState<RenderedFrameState | null>(null);
  const [rendering, setRendering] = useState(false);
  const time = usePlayheadTime(engine);
  const { waiting } = useEnginePlaying(engine);
  const fidelity = usePreviewFidelity(engine);
  const duration = projectDuration(project);
  const empty = duration <= 0;
  const { zoom } = view;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const measure = () => {
      const { width, height } = viewport.getBoundingClientRect();
      setRoom({ width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  // The canvas keeps the project's shape inside whatever room there is.
  const density = Math.min(window.devicePixelRatio || 1, 2);
  const scale =
    zoom === "fit"
      ? Math.min(room.width / project.width, room.height / project.height)
      : zoom / (window.devicePixelRatio || 1);
  const box = {
    width: Math.max(1, Math.floor(project.width * scale)),
    height: Math.max(1, Math.floor(project.height * scale)),
  };
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = Math.min(project.width, Math.round(box.width * density));
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, Math.round((width * project.height) / project.width));
    setDrawn({ width: canvas.width, height: canvas.height });
    engine.attach(canvas);
    return () => engine.attach(null);
  }, [box.width, density, engine, project.height, project.width]);

  // A rendered frame answers for one moment of one edit; moving on puts the live picture back.
  const timeChanged = useChanged(time);
  const projectChanged = useChanged(project);
  if (timeChanged || projectChanged) setFrame(null);
  useEffect(() => {
    if (!frame) return;
    return () => URL.revokeObjectURL(frame.url);
  }, [frame]);

  useImperativeHandle(ref, () => ({
    closeFrame: () => {
      if (frame) setFrame(null);
      return frame !== null;
    },
  }));

  const showRenderedFrame = async () => {
    engine.pause();
    const at = engine.currentTime;
    setRendering(true);
    try {
      const blob = await renderFrame(at);
      setFrame({
        url: URL.createObjectURL(blob),
        timecode: formatTimecode(at, project.frame_rate),
        width: project.width,
        height: project.height,
      });
    } catch (error) {
      onError(formatApiError(error));
    } finally {
      setRendering(false);
    }
  };
  /** Holds the picture as it is now, to compare what comes later against it. */
  const holdReference = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      onView({
        reference: {
          url: canvas.toDataURL("image/png"),
          timecode: formatTimecode(engine.currentTime, project.frame_rate),
        },
      });
    } catch {
      onError("This picture cannot be held for comparing.");
    }
  };

  const shownAt = pictureTime(project, time);
  const track = clip ? trackById(project, clip.track_id) : undefined;
  const editable =
    clip !== null &&
    shownAt >= clip.start &&
    shownAt < clipEnd(clip) &&
    !track?.hidden &&
    !track?.locked;
  const cropped = view.cropping && editable && clip.source_id ? clip : null;
  const cropSource = cropped ? sourceById(project, cropped.source_id) : undefined;
  // Kept while its edges are dragged: a cropped clip is fitted anew, which would size the file
  // under the pointer.
  const cropKey =
    cropped && JSON.stringify([cropped.id, cropped.fit, transformAt(cropped, shownAt)]);
  const fileBox = () => cropped && wholeFileBox(project, cropped, shownAt);
  const [cropBox, setCropBox] = useState(fileBox);
  if (useChanged(cropKey)) setCropBox(fileBox());
  const beside =
    zoom === "fit"
      ? { x: (room.width - box.width) / 2, y: (room.height - box.height) / 2 }
      : { x: 0, y: 0 };
  const cropPlace = cropBox && {
    left: cropBox.left * scale,
    top: cropBox.top * scale,
    width: cropBox.width * scale,
    height: cropBox.height * scale,
  };
  const inPlace =
    cropped !== null &&
    cropPlace !== null &&
    transformAt(cropped, shownAt).rotation === 0 &&
    cropPlace.width >= SMALLEST_CROP_PX.width &&
    cropPlace.height >= SMALLEST_CROP_PX.height &&
    cropPlace.left >= -beside.x - 1 &&
    cropPlace.top >= -beside.y - 1 &&
    cropPlace.left + cropPlace.width <= box.width + beside.x + 1 &&
    cropPlace.top + cropPlace.height <= box.height + beside.y + 1;
  const leftOut = inPlace ? cropped.id : null;
  useEffect(() => {
    engine.leaveOut(leftOut);
    return () => engine.leaveOut(null);
  }, [engine, leftOut]);
  const cropStage = cropped && cropSource && (
    <CropStage
      key={cropped.id}
      engine={engine}
      clip={cropped}
      source={cropSource}
      place={inPlace ? cropPlace : null}
      width={room.width}
      height={room.height}
      onEdit={onEdit}
    />
  );

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const aspect = project.width / project.height;
    onPick(
      clipAtPoint(
        project,
        engine.currentTime,
        {
          x: (event.clientX - bounds.left) / Math.max(1, bounds.width),
          y: (event.clientY - bounds.top) / Math.max(1, bounds.height),
        },
        (candidate) => (candidate.title ? titleBox(candidate.title, aspect) : null),
      ),
    );
  };

  const warning =
    fidelity.adjustUnavailable && !frame
      ? "Color adjustments cannot be drawn here, so adjusted clips show their original colors. " +
        "The export applies them."
      : null;

  return (
    <>
      <div className="video-editor__stage">
        <div
          ref={viewportRef}
          className="video-editor__viewport"
          data-zoomed={zoom !== "fit" || undefined}
          data-scroll-lock-allow
        >
          {empty && emptyAction}
          {/* Pointer only: the clips on the timeline are chosen by keyboard. */}
          <div
            className="video-editor__canvas-box"
            style={box}
            hidden={empty}
            data-cropping={cropSource && !inPlace ? true : undefined}
            onPointerDown={pick}
          >
            <canvas
              ref={canvasRef}
              className="video-editor__canvas"
              aria-label="Timeline preview"
            />
            {guides && (
              <span className="video-editor__guides" aria-hidden="true">
                <span className="video-editor__guide video-editor__guide--action" />
                <span className="video-editor__guide video-editor__guide--title" />
              </span>
            )}
            {view.reference && (
              <ReferenceWipe
                reference={view.reference}
                onClear={() => onView({ reference: null })}
              />
            )}
            {editable && handles && !frame && !cropSource && (
              <PictureHandles
                key={clip.id}
                clip={clip}
                project={project}
                scale={box.width / project.width}
                time={shownAt}
                onTransform={(next, final) => onTransform(clip, next, final)}
                onTitle={(patch, final) => onTitle(clip, patch, final)}
                onPick={(point) =>
                  onPick(
                    clipAtPoint(project, engine.currentTime, point, (candidate) =>
                      candidate.title
                        ? titleBox(candidate.title, project.width / project.height)
                        : null,
                    ),
                  )
                }
                onEditText={onEditText}
              />
            )}
            {frame && <RenderedFrame frame={frame} onClose={() => setFrame(null)} />}
            {inPlace && cropStage}
          </div>
          {!inPlace && cropStage}
          {rendering ? (
            <span className="video-editor__stage-note" role="status">
              <Icon icon={iconLoader2} spin /> Rendering this frame...
            </span>
          ) : waiting ? (
            <span className="video-editor__stage-note video-editor__stage-note--late" role="status">
              <Icon icon={iconLoader2} spin /> Preparing media...
            </span>
          ) : (
            warning &&
            !empty && (
              <span
                className="video-editor__stage-note video-editor__stage-note--warning"
                role="status"
              >
                <Icon icon={iconTriangleAlert} /> {warning}
              </span>
            )
          )}
        </div>
        {view.scopes && !empty && <PreviewScopes source={canvasRef} />}
      </div>

      <div className="video-editor__strip-row">
        <ProjectStrip
          engine={engine}
          project={project}
          range={range}
          view={timelineView}
          onSeek={(at) => engine.scrub(at)}
          onView={onShowSpan}
        />
      </div>

      <div className="video-editor__transport">
        <div className="video-editor__transport-start">
          <TimecodeField
            label="Playhead time"
            className="video-editor__now"
            value={time}
            frameRate={project.frame_rate}
            onCommit={(seconds) => engine.seek(seconds)}
          />
          <Tooltip content={`The project is ${formatClockSeconds(duration)} long`} placement="top">
            <span className="video-editor__total">
              / {formatTimecode(duration, project.frame_rate)}
            </span>
          </Tooltip>
        </div>
        <PlayButtons engine={engine} project={project} empty={empty} onJump={onJump} />
        <div className="video-editor__transport-end">
          <ToolButton
            icon={iconRepeat}
            label="Repeat"
            tooltip={view.repeat ? "Stop repeating" : "Repeat the range, or the whole project"}
            pressed={view.repeat}
            className="video-editor__tool--wide"
            onClick={() => onView({ repeat: !view.repeat })}
          />
          <ZoomMenu
            zoom={zoom}
            onZoom={(next) => onView({ zoom: next })}
            note={
              `${drawn.width} × ${drawn.height} of ${project.width} × ${project.height}` +
              (fidelity.adjustReduced ? `, colors at ${MAX_ADJUST_WIDTH} px` : "")
            }
          />
          <ToolButton
            icon={iconScan}
            label="Safe areas"
            pressed={guides}
            className="video-editor__tool--mid"
            onClick={onGuides}
          />
          <ToolButton
            icon={iconColumns2}
            label="Compare"
            tooltip={view.reference ? "Stop comparing" : "Hold this frame and compare"}
            pressed={view.reference !== null}
            disabled={empty}
            className="video-editor__tool--mid"
            onClick={() => (view.reference ? onView({ reference: null }) : holdReference())}
          />
          <ToolButton
            icon={iconChartBar}
            label="Scopes"
            tooltip="Scopes: light and color of the picture"
            pressed={view.scopes}
            disabled={empty}
            className="video-editor__tool--mid"
            onClick={() => onView({ scopes: !view.scopes })}
          />
          <ToolButton
            icon={iconImageDown}
            label="Export's frame"
            tooltip="This frame as the export renders it"
            pressed={frame !== null}
            disabled={empty || rendering}
            className="video-editor__tool--mid"
            onClick={() => (frame ? setFrame(null) : void showRenderedFrame())}
          />
          <ToolButton
            icon={view.full ? iconMinimize2 : iconMaximize2}
            label={view.full ? "Leave full screen" : "Full screen"}
            shortcut={SHORTCUTS.editorFullScreen}
            onClick={() => onView({ full: !view.full })}
          />
        </div>
      </div>
    </>
  );
}

function PlayButtons({
  engine,
  project,
  empty,
  onJump,
}: {
  engine: PreviewEngine;
  project: Project;
  empty: boolean;
  onJump: (direction: -1 | 1) => void;
}) {
  const { playing } = useEnginePlaying(engine);
  const rate = usePlaybackRate(engine);
  const step = (frames: -1 | 1) =>
    engine.seek(snapToFrame(engine.currentTime + frames / project.frame_rate, project.frame_rate));
  return (
    <div className="video-editor__transport-buttons">
      <ToolButton
        icon={iconSkipBack}
        label="Previous cut"
        shortcut={SHORTCUTS.editorPreviousEdit}
        disabled={empty}
        className="video-editor__tool--wide"
        onClick={() => onJump(-1)}
      />
      <ToolButton
        icon={iconStepBack}
        label="Previous frame"
        shortcut={SHORTCUTS.editorStepBack}
        disabled={empty}
        onClick={() => step(-1)}
      />
      <IconButton
        icon={playing ? iconPause : iconPlay}
        label={playing ? "Pause" : "Play"}
        shortcut={SHORTCUTS.editorPlayPause}
        tooltipPlacement="top"
        className="video-editor__play"
        disabled={empty}
        onClick={() => engine.toggle()}
      >
        {playing && rate !== 1 && <span className="video-editor__rate">{rate}×</span>}
      </IconButton>
      <ToolButton
        icon={iconStepForward}
        label="Next frame"
        shortcut={SHORTCUTS.editorStepForward}
        disabled={empty}
        onClick={() => step(1)}
      />
      <ToolButton
        icon={iconSkipForward}
        label="Next cut"
        shortcut={SHORTCUTS.editorNextEdit}
        disabled={empty}
        className="video-editor__tool--wide"
        onClick={() => onJump(1)}
      />
    </div>
  );
}

function ZoomMenu({
  zoom,
  onZoom,
  note,
}: {
  zoom: PictureZoom;
  onZoom: (zoom: PictureZoom) => void;
  /** How many pixels the monitor draws of the project's. */
  note: string;
}) {
  const menu = usePopupMenu();
  const current = ZOOMS.find(({ value }) => value === zoom)?.label ?? "Fit";
  return (
    <div ref={menu.rootRef} className="video-editor__zoom">
      <span className="video-editor__zoom-divider" aria-hidden="true" />
      <Tooltip content={`Size of the picture: ${note}`} placement="top">
        <Button
          variant="text"
          size="sm"
          iconEnd={iconChevronsUpDown}
          aria-label={`Size of the picture: ${current}`}
          {...menu.triggerProps}
        >
          {current}
        </Button>
      </Tooltip>
      <Menu menu={menu} label="Size of the picture" placement="top-end">
        {ZOOMS.map(({ value, label }) => (
          <MenuItem
            key={value}
            kind="radio"
            checked={value === zoom}
            label={label}
            description={value === "fit" ? note : undefined}
            onSelect={() => {
              menu.close();
              onZoom(value);
            }}
          />
        ))}
      </Menu>
    </div>
  );
}
