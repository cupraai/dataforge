import { formatTimecode } from "@/entities/edit/timecode";
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import { useTimelineGestures } from "@/workspaces/timeline/hooks/useTimelineGestures";
import { transitionFades } from "@/workspaces/timeline/lib/composition";
import { lanesOf, type Lane, type LaneSize } from "@/workspaces/timeline/lib/lanes";
import type { PreviewEngine, SourceLocation } from "@/workspaces/timeline/lib/previewEngine";
import type { EditorSelection } from "@/workspaces/timeline/lib/selection";
import { seconds } from "@/entities/edit/sliderUnits";
import {
  clipEnd,
  clipLabel,
  EPSILON,
  moveTrack,
  projectDuration,
  removeTrack,
  sourceById,
  transitionOverlap,
  updateTrack,
  withLinked,
  type Clip,
  type EditResult,
  type Project,
  type TimeRange,
} from "@/workspaces/timeline/lib/timeline";
import {
  clampZoom,
  type EdgeMode,
  type TimelineTool,
} from "@/workspaces/timeline/lib/timelineTools";
import type { TimelineViewStore } from "@/workspaces/timeline/lib/timelineView";
import { useDebouncedValue } from "@/shared/hooks/useDebouncedValue";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { useNonPassiveWheel } from "@/shared/hooks/useNonPassiveWheel";
import { iconBlend } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Icon } from "@/shared/ui/Icon";
import { PointerNote } from "./PointerNote";
import { TimelineClip } from "./TimelineClip";
import type { MenuPlace } from "./TimelineMenu";
import { TimelineRuler } from "./TimelineRuler";
import { TrackHeader } from "./TrackHeader";

/** Width of the track headers; a phone has room for the names alone. */
const HEADER_PX = 172;
const PHONE_HEADER_PX = 46;
const PHONE_QUERY = "(max-width: 640px)";
/** Room before 00:00, so the playhead and a clip's first edge never sit under the headers. */
const ORIGIN_PX = 10;
/** Empty timeline after the last clip, so there is room to drop and drag. */
const TAIL_PX = 240;
/** What an empty project shows: a stretch of time to drop into. */
const EMPTY_FIT_SECONDS = 20;
/** How long the zoom and the scroll position rest before the clips' pictures follow them. */
const LEVEL_SETTLE_MS = 300;
const SCROLL_SETTLE_MS = 120;
/** How far ahead of the right edge the view pages forward while playing. */
const FOLLOW_MARGIN_PX = 40;
/** A dissolve shows its sign from this size on. */
const DISSOLVE_ICON_PX = { width: 18, height: 26 };
const GAP_LABEL_PX = 60;
/** The least a dissolve is drawn, so that it can be hit. */
const NARROWEST_DISSOLVE_PX = 10;

export interface TimelineHandle {
  /** Shows the whole project. */
  fit: () => void;
  showSpan: (span: TimeRange) => void;
}

interface TimelineProps {
  ref?: Ref<TimelineHandle>;
  project: Project;
  engine: PreviewEngine;
  sources: ReadonlyMap<string, SourceLocation>;
  selection: EditorSelection;
  onSelect: (selection: EditorSelection) => void;
  range: TimeRange | null;
  onRange: (range: TimeRange | null) => void;
  tool: TimelineTool;
  edges: EdgeMode;
  snapping: boolean;
  laneSize: LaneSize;
  pxPerSecond: number;
  onZoom: (pxPerSecond: number) => void;
  view: TimelineViewStore;
  onPreview: (project: Project) => void;
  onCommit: (project: Project) => void;
  onError: (message: string) => void;
  onSeek: (time: number) => void;
  onScrub: (time: number) => void;
  onDropSources: (paths: string[], time: number, trackId: string) => void;
  onMenu: (place: MenuPlace) => void;
}

export function Timeline({
  ref,
  project,
  engine,
  sources,
  selection,
  onSelect,
  range,
  onRange,
  tool,
  edges,
  snapping,
  laneSize,
  pxPerSecond,
  onZoom,
  view: viewStore,
  onPreview,
  onCommit,
  onError,
  onSeek,
  onScrub,
  onDropSources,
  onMenu,
}: TimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const bladeRef = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ left: 0, width: 0 });
  const headerPx = useMediaQuery(PHONE_QUERY) ? PHONE_HEADER_PX : HEADER_PX;
  const lanesWidth = Math.max(0, scroll.width - headerPx);

  const { clips, frame_rate: frameRate, tracks } = project;
  const duration = projectDuration(project);
  // The lanes always reach the right edge, however short the project or far out the zoom.
  const contentWidth = Math.max(ORIGIN_PX + duration * pxPerSecond + TAIL_PX, lanesWidth);
  const at = (time: number) => ORIGIN_PX + time * pxPerSecond;
  const lanes = useMemo(() => lanesOf(tracks, laneSize), [laneSize, tracks]);
  const laneOf = (trackId: string) => lanes.find((lane) => lane.track.id === trackId);

  const gestures = useTimelineGestures({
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
    origin: ORIGIN_PX,
    onPreview,
    onCommit,
    onError,
    onSeek,
    onScrub,
    onDropSources,
    onMenu,
  });
  const { draggingRef, feedback, ghost } = gestures;

  // Pictures follow the zoom once it settles, and the scroll position a moment after it stops.
  const levelPx = useDebouncedValue(pxPerSecond, LEVEL_SETTLE_MS);
  const settledLeft = useDebouncedValue(scroll.left, SCROLL_SETTLE_MS);
  const near = useMemo<TimeRange>(() => {
    // Before the timeline is measured, everything counts as in view.
    if (lanesWidth <= 0) return { start: 0, end: Infinity };
    const start = (settledLeft - ORIGIN_PX) / pxPerSecond;
    const length = lanesWidth / pxPerSecond;
    return { start: start - length, end: start + 2 * length };
  }, [lanesWidth, pxPerSecond, settledLeft]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const measure = () => setScroll({ left: scroller.scrollLeft, width: scroller.clientWidth });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    scroller.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", measure);
    };
  }, []);
  useEffect(() => {
    if (lanesWidth <= 0) return;
    const from = scroll.left === 0 ? 0 : (scroll.left - ORIGIN_PX) / pxPerSecond;
    const to = (scroll.left + lanesWidth - ORIGIN_PX) / pxPerSecond;
    viewStore.set({ start: from, end: to });
  }, [lanesWidth, pxPerSecond, scroll.left, viewStore]);

  /* ---------- Zoom ---------- */

  const shownPxRef = useRef(pxPerSecond);
  /** The moment a zoom keeps in place, and where it is, in pixels from the headers. */
  const anchorRef = useRef<{ time: number; offset: number } | null>(null);
  useLayoutEffect(() => {
    const before = shownPxRef.current;
    shownPxRef.current = pxPerSecond;
    const scroller = scrollRef.current;
    if (!scroller || before === pxPerSecond) return;
    let anchor = anchorRef.current;
    anchorRef.current = null;
    if (!anchor) {
      // Without a pointer: the visible playhead, else the left edge.
      const offset = ORIGIN_PX + engine.currentTime * before - scroller.scrollLeft;
      const inView = offset >= 0 && offset <= scroller.clientWidth - headerPx;
      anchor = inView
        ? { time: engine.currentTime, offset }
        : { time: (scroller.scrollLeft - ORIGIN_PX) / before, offset: 0 };
    }
    scroller.scrollLeft = Math.max(0, ORIGIN_PX + anchor.time * pxPerSecond - anchor.offset);
  }, [engine, headerPx, pxPerSecond]);

  /** Puts ``span`` across the whole width. */
  const showSpan = ({ start, end }: TimeRange) => {
    if (lanesWidth <= 0) return;
    const next = clampZoom((lanesWidth - ORIGIN_PX) / Math.max(0.2, end - start));
    anchorRef.current = { time: start, offset: ORIGIN_PX };
    onZoom(next);
    // An unchanged zoom runs no effect, so the scroll position is set here.
    if (next === pxPerSecond && scrollRef.current) scrollRef.current.scrollLeft = start * next;
  };
  const whole = duration > 0 ? duration * 1.04 : EMPTY_FIT_SECONDS;
  const fit = () => showSpan({ start: 0, end: whole });
  useImperativeHandle(ref, () => ({ fit, showSpan }));

  // Each project starts in full, and so do its first clips; zooming is the user's from then on.
  const startedRef = useRef<{ id: string; empty: boolean } | null>(null);
  useLayoutEffect(() => {
    if (lanesWidth <= 0) return;
    const before = startedRef.current;
    startedRef.current = { id: project.id, empty: clips.length === 0 };
    const opened = before?.id !== project.id;
    if (opened || (before.empty && whole > EMPTY_FIT_SECONDS)) fit();
  });

  // Ctrl/Cmd + wheel zooms; a plain wheel scrolls sideways while every track fits.
  useNonPassiveWheel(scrollRef, (event, scroller) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const left = event.clientX - scroller.getBoundingClientRect().left - headerPx;
      const offset = Math.max(0, left);
      const time = (scroller.scrollLeft + offset - ORIGIN_PX) / pxPerSecond;
      anchorRef.current = { time, offset };
      onZoom(clampZoom(pxPerSecond * (event.deltaY < 0 ? 1.25 : 0.8)));
      return;
    }
    const fits = scroller.scrollHeight <= scroller.clientHeight + 1;
    if (fits && event.deltaX === 0 && event.deltaY !== 0 && !event.shiftKey) {
      event.preventDefault();
      scroller.scrollLeft += event.deltaY;
    }
  });

  /* ---------- Playhead ---------- */

  // The line follows the clock without React; the view pages along while playing, and goes
  // where the playhead was sent.
  useEffect(() => {
    const place = (time: number) => {
      const x = ORIGIN_PX + time * pxPerSecond;
      for (const element of [lineRef.current, knobRef.current]) {
        if (element) element.style.transform = `translateX(${x}px)`;
      }
      return x;
    };
    place(engine.currentTime);
    return engine.subscribe((time) => {
      const x = place(time);
      const scroller = scrollRef.current;
      if (!scroller || draggingRef.current) return;
      const width = scroller.clientWidth - headerPx;
      const from = x - scroller.scrollLeft;
      if (width <= 0 || (from >= 0 && from <= width - (engine.isPlaying ? FOLLOW_MARGIN_PX : 0))) {
        return;
      }
      scroller.scrollLeft = Math.max(0, x - (engine.isPlaying ? FOLLOW_MARGIN_PX : width / 2));
    });
  }, [draggingRef, engine, headerPx, pxPerSecond]);

  /* ---------- What the clips need to know of each other ---------- */

  const { mates, crossings, dissolves, fades, hiddenNames } = useMemo(() => {
    const partners = withLinked(project, selection.clips);
    return {
      mates: partners,
      crossings: tracks.flatMap((track) =>
        track.kind === "audio" ? crossfadesOn(project, track.id) : [],
      ),
      dissolves: project.transitions.flatMap((transition) => {
        const outgoing = project.clips.find((clip) => clip.id === transition.from_clip_id);
        if (!outgoing) return [];
        const length = transitionOverlap(project, transition);
        const start = clipEnd(outgoing) - length;
        return [{ ...transition, trackId: outgoing.track_id, start, length }];
      }),
      fades: transitionFades(project),
      hiddenNames: soundsUnderTheirPicture(project),
    };
  }, [project, selection.clips, tracks]);

  const apply = (result: EditResult) => {
    if (result.project) onCommit(result.project);
    else onError(result.error);
  };
  const firstAudio = tracks.findIndex((track) => track.kind === "audio");
  const lanesHeight = lanes.reduce((sum, lane) => sum + lane.height, 0);
  const gapLane = selection.gap && laneOf(selection.gap.trackId);
  const ghostLane = ghost && laneOf(ghost.trackId);

  return (
    <div
      ref={scrollRef}
      className="video-timeline__scroll"
      style={
        {
          "--track-header-width": `${headerPx}px`,
          "--timeline-origin": `${ORIGIN_PX}px`,
        } as CSSProperties
      }
      data-scroll-lock-allow
    >
      <div className="video-timeline__grid" style={{ width: contentWidth + headerPx }}>
        <div className="video-timeline__corner" />
        <div
          className="video-timeline__ruler"
          onPointerDown={gestures.onRulerPointerDown}
          role="slider"
          aria-label="Timeline position"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration * 100) / 100}
          aria-valuenow={Math.round(engine.currentTime * 100) / 100}
          aria-valuetext={formatTimecode(engine.currentTime, frameRate)}
          tabIndex={-1}
        >
          <TimelineRuler
            pxPerSecond={pxPerSecond}
            origin={ORIGIN_PX}
            width={contentWidth}
            duration={duration}
            frameRate={frameRate}
            markers={project.markers}
            range={range}
          />
          <div ref={knobRef} className="video-timeline__knob" aria-hidden="true" />
        </div>

        <div className="video-timeline__headers">
          {lanes.map(({ track, height }, index) => (
            <TrackHeader
              key={track.id}
              track={track}
              engine={engine}
              height={height}
              divided={index === firstAudio && index > 0}
              empty={!clips.some((clip) => clip.track_id === track.id)}
              level={track.kind === "audio" && !track.collapsed && laneSize !== "small"}
              onUpdate={(patch, final) => {
                const { project: next } = updateTrack(project, track.id, patch);
                if (next) (final ? onCommit : onPreview)(next);
              }}
              onMove={(direction) => apply(moveTrack(project, track.id, direction))}
              onRemove={() => apply(removeTrack(project, track.id))}
              onDrag={(event) => gestures.dragTrack(event, track.id)}
            />
          ))}
        </div>

        {/* Presses and keys are handled here for all clips; each clip is a button of its own. */}
        <div
          ref={lanesRef}
          className={classNames(
            "video-timeline__lanes",
            `video-timeline__lanes--${tool}`,
            edges !== "trim" && "video-timeline__lanes--together",
            feedback.dragging && "video-timeline__lanes--dragging",
          )}
          style={{ width: contentWidth, height: lanesHeight }}
          {...gestures.lanesProps}
        >
          {lanes.map(({ track, top, height }, index) => (
            <div
              key={track.id}
              className={classNames(
                "video-timeline__lane",
                index === firstAudio && index > 0 && "video-timeline__lane--divided",
                track.collapsed && "video-timeline__lane--folded",
                track.locked && "video-timeline__lane--locked",
                (track.hidden || track.muted) && "video-timeline__lane--quiet",
              )}
              style={{ top, height }}
              data-track={track.id}
            >
              {clips
                .filter((clip) => clip.track_id === track.id)
                .map((clip) => (
                  <TimelineClip
                    key={clip.id}
                    clip={clip}
                    label={clipLabel(project, clip)}
                    named={!hiddenNames.has(clip.id)}
                    location={clip.source_id ? sources.get(clip.source_id) : undefined}
                    sourceDuration={sourceById(project, clip.source_id)?.duration ?? null}
                    frameRate={frameRate}
                    pxPerSecond={pxPerSecond}
                    levelPx={levelPx}
                    view={near}
                    left={at(clip.start)}
                    laneHeight={height}
                    folded={track.collapsed}
                    selected={selection.clips.has(clip.id)}
                    mate={mates.has(clip.id) && !selection.clips.has(clip.id)}
                    dissolveOut={
                      dissolves.find((item) => item.from_clip_id === clip.id)?.length ?? 0
                    }
                    crossIn={fades.fadeIn.get(clip.id) ?? 0}
                    crossOut={fades.fadeOut.get(clip.id) ?? 0}
                  />
                ))}
              {crossings
                .filter((crossing) => crossing.trackId === track.id)
                .map(({ id, start, end }) => (
                  <span
                    key={id}
                    className="video-timeline__crossfade"
                    style={{ left: at(start), width: (end - start) * pxPerSecond }}
                    aria-hidden="true"
                  />
                ))}
              {dissolves
                .filter((dissolve) => dissolve.trackId === track.id)
                .map(({ id, start, length }) => {
                  const width = Math.max(NARROWEST_DISSOLVE_PX, length * pxPerSecond);
                  const roomy = width > DISSOLVE_ICON_PX.width && height > DISSOLVE_ICON_PX.height;
                  return (
                    <div
                      key={id}
                      className={classNames(
                        "video-timeline__dissolve",
                        selection.transitionId === id && "video-timeline__dissolve--selected",
                      )}
                      style={{ left: at(start), width }}
                      data-dissolve={id}
                    >
                      <button
                        type="button"
                        aria-label={`Cross-dissolve, ${length.toFixed(2)} seconds`}
                        aria-pressed={selection.transitionId === id}
                        // A press chooses it already; Enter and Space only fire this.
                        onClick={() => onSelect({ clips: new Set(), transitionId: id, gap: null })}
                      >
                        {roomy && <Icon icon={iconBlend} />}
                      </button>
                      {(["start", "end"] as const).map((edge) => (
                        <span
                          key={edge}
                          className={`video-timeline__dissolve-edge video-timeline__dissolve-edge--${edge}`}
                          data-dissolve-edge={edge}
                          aria-hidden="true"
                        />
                      ))}
                    </div>
                  );
                })}
            </div>
          ))}

          {clips.length === 0 && (
            <p className="video-timeline__empty">Drag files here from Media</p>
          )}
          {selection.gap && gapLane && (
            <SpanMark
              className="video-timeline__gap"
              lane={gapLane}
              left={at(selection.gap.start)}
              width={(selection.gap.end - selection.gap.start) * pxPerSecond}
            >
              {(selection.gap.end - selection.gap.start) * pxPerSecond > GAP_LABEL_PX &&
                `Gap, ${seconds.format(selection.gap.end - selection.gap.start)}`}
            </SpanMark>
          )}
          {ghost && ghostLane && (
            <SpanMark
              className={classNames(
                "video-timeline__ghost",
                ghost.refused && "video-timeline__ghost--refused",
              )}
              lane={ghostLane}
              left={at(ghost.start)}
              width={ghost.duration * pxPerSecond}
            />
          )}
          {range && range.end > range.start && (
            <div
              className="video-timeline__range"
              style={{ left: at(range.start), width: (range.end - range.start) * pxPerSecond }}
              aria-hidden="true"
            />
          )}
          {project.markers.map((marker) => (
            <div
              key={marker.id}
              className="video-timeline__marker-line"
              // On whole pixels: a line of one would blur into two.
              style={{ left: Math.round(at(marker.time)) }}
              aria-hidden="true"
            />
          ))}
          {feedback.marquee && (
            <div
              className="video-timeline__marquee"
              style={{ ...feedback.marquee }}
              aria-hidden="true"
            />
          )}
          {feedback.snapAt !== null && (
            <div
              className="video-timeline__snap"
              style={{ left: at(feedback.snapAt) }}
              aria-hidden="true"
            />
          )}
          <div ref={bladeRef} className="video-timeline__blade" aria-hidden="true" />
          <div ref={lineRef} className="video-timeline__playhead" aria-hidden="true" />
        </div>
      </div>
      {feedback.note && <PointerNote {...feedback.note} />}
    </div>
  );
}

/** A box over a stretch of one lane, inset as the clips are. */
function SpanMark({
  className,
  lane,
  left,
  width,
  children,
}: {
  className: string;
  lane: Lane;
  left: number;
  width: number;
  children?: ReactNode;
}) {
  return (
    <div className={className} style={{ left, width, top: lane.top, height: lane.height }}>
      {children}
    </div>
  );
}

/** Where sound on an audio track overlaps the next clip, and so cross-fades into it. */
function crossfadesOn(project: Project, trackId: string) {
  const ordered = project.clips
    .filter((clip) => clip.track_id === trackId)
    .sort((a, b) => a.start - b.start);
  return ordered.slice(1).flatMap((clip, index) => {
    const end = clipEnd(ordered[index]);
    return end - clip.start > EPSILON ? [{ id: clip.id, trackId, start: clip.start, end }] : [];
  });
}

/** Sound that starts with its own picture: the name above it says what it is. */
function soundsUnderTheirPicture(project: Project): ReadonlySet<string> {
  const pictures = new Map<string, Clip>();
  for (const clip of project.clips) {
    if (clip.link_id && clip.kind !== "audio") pictures.set(clip.link_id, clip);
  }
  return new Set(
    project.clips
      .filter((clip) => {
        const picture = clip.kind === "audio" && clip.link_id && pictures.get(clip.link_id);
        return picture && Math.abs(picture.start - clip.start) < EPSILON;
      })
      .map((clip) => clip.id),
  );
}
