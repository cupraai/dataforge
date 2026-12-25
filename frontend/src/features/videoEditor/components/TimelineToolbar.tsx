import { LANE_SIZES, type LaneSize } from "@/features/videoEditor/lib/lanes";
import {
  clampZoom,
  MAX_PX_PER_SECOND,
  MIN_PX_PER_SECOND,
  ZOOM_STEP,
  type EdgeMode,
  type TimelineTool,
} from "@/features/videoEditor/lib/timelineTools";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconBlade,
  iconCloseGap,
  iconCopyPlus,
  iconFilm,
  iconFitWidth,
  iconFlag,
  iconListPlus,
  iconMagnet,
  iconMousePointer,
  iconMusic,
  iconRangeSelect,
  iconRedo2,
  iconScissors,
  iconTrash2,
  iconType,
  iconUndo2,
  iconUnfoldVertical,
  iconZoomIn,
  iconZoomOut,
  type AppIcon,
} from "@/shared/icons";
import { SHORTCUTS, type ShortcutDefinition } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem } from "@/shared/ui/Menu";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Slider } from "@/shared/ui/Slider";
import { Tooltip } from "@/shared/ui/Tooltip";
import { ToolButton } from "./ToolButton";

/** What the toolbar and the right-click menu do to the timeline. */
export interface TimelineCommands {
  split: () => void;
  duplicate: () => void;
  /** Deletes what is chosen; its time stays empty. */
  remove: () => void;
  /** Takes out the range, the gap or the chosen clips, and moves the rest up. */
  closeGap: () => void;
  addTitle: () => void;
  addMarker: () => void;
}

interface TimelineToolbarProps {
  commands: TimelineCommands;
  tool: TimelineTool;
  onTool: (tool: TimelineTool) => void;
  edges: EdgeMode;
  onEdges: (edges: EdgeMode) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Whether clips are chosen, and whether anything is: a clip, a dissolve or a gap. */
  hasClips: boolean;
  hasSelection: boolean;
  hasRange: boolean;
  onAddTrack: (kind: "video" | "audio") => void;
  snapping: boolean;
  onSnapping: () => void;
  laneSize: LaneSize;
  onLaneSize: (size: LaneSize) => void;
  pxPerSecond: number;
  onZoom: (pxPerSecond: number) => void;
  onFit: () => void;
}

const TOOLS: readonly SegmentOption<TimelineTool>[] = [
  {
    value: "select",
    label: "Select",
    hint: "Select: move, trim, choose",
    icon: iconMousePointer,
    shortcut: SHORTCUTS.editorSelectTool,
  },
  {
    value: "blade",
    label: "Blade",
    hint: "Blade: click a clip to cut it",
    icon: iconBlade,
    shortcut: SHORTCUTS.editorBladeTool,
  },
  {
    value: "range",
    label: "Range",
    hint: "Range: drag over a stretch of time",
    icon: iconRangeSelect,
    shortcut: SHORTCUTS.editorRangeTool,
  },
];

const EDGES: readonly SegmentOption<EdgeMode>[] = [
  { value: "trim", label: "Trim", hint: "Changes this clip and leaves the rest in place" },
  {
    value: "ripple",
    label: "Ripple",
    hint: "What follows moves along, so no gap opens",
    shortcut: SHORTCUTS.editorRippleTool,
  },
  {
    value: "roll",
    label: "Roll",
    hint: "Moves the cut between two clips",
    shortcut: SHORTCUTS.editorRollTool,
  },
];

const LOWEST_ZOOM = Math.log(MIN_PX_PER_SECOND);
const HIGHEST_ZOOM = Math.log(MAX_PX_PER_SECOND);

function Divider() {
  return <span className="video-timeline__divider" aria-hidden="true" />;
}

/** A tool with its name beside it while there is room; narrow windows keep the icon. */
function NamedTool({
  icon,
  label,
  hint,
  shortcut,
  disabled,
  onClick,
}: {
  icon: AppIcon;
  label: string;
  hint: string;
  shortcut?: ShortcutDefinition;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={hint} shortcut={shortcut} placement="top">
      <Button
        icon={icon}
        variant="text"
        className="video-timeline__named-tool"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        <span className="video-timeline__tool-label">{label}</span>
      </Button>
    </Tooltip>
  );
}

export function TimelineToolbar({
  commands,
  tool,
  onTool,
  edges,
  onEdges,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  hasClips,
  hasSelection,
  hasRange,
  onAddTrack,
  snapping,
  onSnapping,
  laneSize,
  onLaneSize,
  pxPerSecond,
  onZoom,
  onFit,
}: TimelineToolbarProps) {
  return (
    <div className="video-timeline__tools">
      <div className="video-timeline__toolbar" role="toolbar" aria-label="Timeline tools">
        <ToolButton
          icon={iconUndo2}
          label="Undo"
          shortcut={SHORTCUTS.editorUndo}
          disabled={!canUndo}
          onClick={onUndo}
        />
        <ToolButton
          icon={iconRedo2}
          label="Redo"
          shortcut={SHORTCUTS.editorRedo}
          disabled={!canRedo}
          onClick={onRedo}
        />
        <Divider />
        <SegmentedControl label="Tool" icons value={tool} options={TOOLS} onChange={onTool} />
        <span className="video-timeline__edges">
          <span className="video-timeline__edges-label" aria-hidden="true">
            Edges
          </span>
          <SegmentedControl
            label="What dragging an edge does"
            value={edges}
            options={EDGES}
            onChange={onEdges}
          />
        </span>
        <Divider />
        <NamedTool
          icon={iconScissors}
          label="Split"
          hint="Split at the playhead"
          shortcut={SHORTCUTS.editorSplit}
          onClick={commands.split}
        />
        <ToolButton
          icon={iconCopyPlus}
          label="Duplicate"
          shortcut={SHORTCUTS.editorDuplicate}
          disabled={!hasClips}
          onClick={commands.duplicate}
        />
        <ToolButton
          icon={iconTrash2}
          label="Delete"
          tooltip="Delete, and leave a gap"
          shortcut={SHORTCUTS.editorDelete}
          disabled={!hasSelection}
          onClick={commands.remove}
        />
        <NamedTool
          icon={iconCloseGap}
          label="Close gap"
          hint={hasRange ? "Take the range out and close the gap" : "Delete and close the gap"}
          shortcut={SHORTCUTS.editorCloseGap}
          disabled={!hasSelection && !hasRange}
          onClick={commands.closeGap}
        />
        <Divider />
        <NamedTool
          icon={iconType}
          label="Title"
          hint="Add a title at the playhead"
          onClick={commands.addTitle}
        />
        <NamedTool
          icon={iconFlag}
          label="Marker"
          hint="Add a marker at the playhead"
          shortcut={SHORTCUTS.editorAddMarker}
          onClick={commands.addMarker}
        />
        <AddTrackMenu onAdd={onAddTrack} />
        <span className="video-timeline__tools-room" />
        <ToolButton
          icon={iconMagnet}
          label="Snapping"
          tooltip={snapping ? "Snapping is on" : "Snapping is off"}
          shortcut={SHORTCUTS.editorSnapping}
          pressed={snapping}
          onClick={onSnapping}
        />
        <LaneSizeMenu size={laneSize} onSize={onLaneSize} />
        <span className="video-timeline__zoom">
          <IconButton
            icon={iconZoomOut}
            label="Zoom out"
            shortcut={SHORTCUTS.editorZoomOut}
            tooltipPlacement="top"
            size="sm"
            variant="ghost"
            onClick={() => onZoom(pxPerSecond / ZOOM_STEP)}
          />
          <Slider
            size="sm"
            min={LOWEST_ZOOM}
            max={HIGHEST_ZOOM}
            step={0.01}
            // No fill: a zoom is a place between two ends, not an amount.
            origin={Math.log(clampZoom(pxPerSecond))}
            value={Math.log(clampZoom(pxPerSecond))}
            aria-label="Zoom of the timeline"
            aria-valuetext={`${Math.round(pxPerSecond)} pixels per second`}
            onChange={(event) => onZoom(Math.exp(Number(event.target.value)))}
          />
          <IconButton
            icon={iconZoomIn}
            label="Zoom in"
            shortcut={SHORTCUTS.editorZoomIn}
            tooltipPlacement="top"
            size="sm"
            variant="ghost"
            onClick={() => onZoom(pxPerSecond * ZOOM_STEP)}
          />
        </span>
        <ToolButton
          icon={iconFitWidth}
          label="Show the whole project"
          shortcut={SHORTCUTS.editorZoomFit}
          onClick={onFit}
        />
      </div>
    </div>
  );
}

function AddTrackMenu({ onAdd }: { onAdd: (kind: "video" | "audio") => void }) {
  const menu = usePopupMenu();
  const pick = (kind: "video" | "audio") => () => {
    menu.close();
    onAdd(kind);
  };
  return (
    <div ref={menu.rootRef} className="video-timeline__menu">
      <IconButton
        icon={iconListPlus}
        label="Add a track"
        tooltipPlacement="top"
        variant="ghost"
        {...menu.triggerProps}
      />
      <Menu menu={menu} label="Add a track" placement="top-start">
        <MenuItem icon={iconFilm} label="Video track" onSelect={pick("video")} />
        <MenuItem icon={iconMusic} label="Audio track" onSelect={pick("audio")} />
      </Menu>
    </div>
  );
}

function LaneSizeMenu({ size, onSize }: { size: LaneSize; onSize: (size: LaneSize) => void }) {
  const menu = usePopupMenu();
  return (
    <div ref={menu.rootRef} className="video-timeline__menu">
      <IconButton
        icon={iconUnfoldVertical}
        label="Track height"
        tooltipPlacement="top"
        variant="ghost"
        {...menu.triggerProps}
      />
      <Menu menu={menu} label="Track height" placement="top-end">
        {LANE_SIZES.map(({ value, label }) => (
          <MenuItem
            key={value}
            kind="radio"
            checked={value === size}
            label={label}
            onSelect={() => {
              menu.close();
              onSize(value);
            }}
          />
        ))}
      </Menu>
    </div>
  );
}
