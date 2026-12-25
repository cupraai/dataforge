import { useCallback, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { VideoProjectState } from "@/features/videoEditor/hooks/useVideoProject";
import type { LaneSize } from "@/features/videoEditor/lib/lanes";
import type { PreviewEngine, SourceLocation } from "@/features/videoEditor/lib/previewEngine";
import { isNothingSelected, type EditorSelection } from "@/features/videoEditor/lib/selection";
import { addTrack, type TimeRange } from "@/features/videoEditor/lib/timeline";
import {
  clampZoom,
  ZOOM_STEP,
  type EdgeMode,
  type TimelineTool,
} from "@/features/videoEditor/lib/timelineTools";
import type { TimelineViewStore } from "@/features/videoEditor/lib/timelineView";
import { MeterColumn } from "./MeterColumn";
import { Timeline, type TimelineHandle } from "./Timeline";
import { TimelineMenu, type MenuCommands, type MenuPlace } from "./TimelineMenu";
import { TimelineToolbar } from "./TimelineToolbar";

/** Where the zoom stands before the project has been fitted to the width. */
const FIRST_PX_PER_SECOND = 40;

export interface TimelinePanelHandle extends TimelineHandle {
  zoomIn: () => void;
  zoomOut: () => void;
}

interface TimelinePanelProps {
  ref?: Ref<TimelinePanelHandle>;
  state: VideoProjectState;
  engine: PreviewEngine;
  sources: ReadonlyMap<string, SourceLocation>;
  selection: EditorSelection;
  onSelect: (selection: EditorSelection) => void;
  range: TimeRange | null;
  onRange: (range: TimeRange | null) => void;
  tool: TimelineTool;
  onTool: (tool: TimelineTool) => void;
  edges: EdgeMode;
  onEdges: (edges: EdgeMode) => void;
  snapping: boolean;
  onSnapping: () => void;
  laneSize: LaneSize;
  onLaneSize: (size: LaneSize) => void;
  view: TimelineViewStore;
  commands: MenuCommands;
  canPaste: boolean;
  onError: (message: string) => void;
  onSeek: (time: number) => void;
  onScrub: (time: number) => void;
  onDropSources: (paths: string[], time: number, trackId: string) => void;
  onOpenMix: () => void;
}

/** The tools, the tracks and the level of the mix. */
export function TimelinePanel({
  ref,
  state,
  engine,
  selection,
  range,
  tool,
  onTool,
  edges,
  onEdges,
  snapping,
  onSnapping,
  laneSize,
  onLaneSize,
  commands,
  canPaste,
  onError,
  onOpenMix,
  ...timeline
}: TimelinePanelProps) {
  const { project } = state;
  const timelineRef = useRef<TimelineHandle>(null);
  const [pxPerSecond, setPxPerSecond] = useState(FIRST_PX_PER_SECOND);
  const [menu, setMenu] = useState<MenuPlace | null>(null);
  const focusRef = useRef<Element | null>(null);

  const zoom = useCallback((next: number) => setPxPerSecond(clampZoom(next)), []);
  useImperativeHandle(ref, () => ({
    fit: () => timelineRef.current?.fit(),
    showSpan: (span) => timelineRef.current?.showSpan(span),
    zoomIn: () => zoom(pxPerSecond * ZOOM_STEP),
    zoomOut: () => zoom(pxPerSecond / ZOOM_STEP),
  }));

  return (
    <>
      <TimelineToolbar
        commands={commands}
        tool={tool}
        onTool={onTool}
        edges={edges}
        onEdges={onEdges}
        canUndo={state.canUndo}
        canRedo={state.canRedo}
        onUndo={state.undo}
        onRedo={state.redo}
        hasClips={selection.clips.size > 0}
        hasSelection={!isNothingSelected(selection)}
        hasRange={range !== null && range.end > range.start}
        onAddTrack={(kind) => {
          const result = addTrack(project, kind);
          if (result.project) state.commit(result.project);
          else onError(result.error);
        }}
        snapping={snapping}
        onSnapping={onSnapping}
        laneSize={laneSize}
        onLaneSize={onLaneSize}
        pxPerSecond={pxPerSecond}
        onZoom={zoom}
        onFit={() => timelineRef.current?.fit()}
      />
      <div className="video-timeline">
        <Timeline
          {...timeline}
          ref={timelineRef}
          project={project}
          engine={engine}
          selection={selection}
          range={range}
          tool={tool}
          edges={edges}
          snapping={snapping}
          laneSize={laneSize}
          pxPerSecond={pxPerSecond}
          onZoom={zoom}
          onPreview={state.preview}
          onCommit={state.commit}
          onError={onError}
          onMenu={(place) => {
            focusRef.current = document.activeElement;
            setMenu(place);
          }}
        />
        <MeterColumn engine={engine} onOpenMix={onOpenMix} />
      </div>
      <TimelineMenu
        place={menu}
        commands={commands}
        canPaste={canPaste}
        onClose={() => {
          setMenu(null);
          if (focusRef.current instanceof HTMLElement) focusRef.current.focus();
        }}
      />
    </>
  );
}
