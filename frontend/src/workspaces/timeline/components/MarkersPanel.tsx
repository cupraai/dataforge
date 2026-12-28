import { useRef, useState } from "react";
import {
  addMarker,
  markerLabel,
  removeMarker,
  updateMarker,
  type Marker,
} from "@/workspaces/timeline/lib/markers";
import {
  EPSILON,
  snapToFrame,
  type EditResult,
  type Project,
} from "@/workspaces/timeline/lib/timeline";
import { useChanged } from "@/shared/hooks/useChanged";
import { iconFlag, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { IconButton } from "@/shared/ui/IconButton";
import { SearchInput } from "@/shared/ui/SearchInput";
import { Tooltip } from "@/shared/ui/Tooltip";
import { Hint } from "./InspectorParts";
import { TimecodeField } from "@/entities/edit/ui/TimecodeField";

/** The project's markers in time order: jump to one, rename it, note it, move or remove it. */
export function MarkersPanel({
  project,
  time,
  onSeek,
  onEdit,
}: {
  project: Project;
  time: number;
  onSeek: (time: number) => void;
  onEdit: (result: EditResult) => void;
}) {
  const [filter, setFilter] = useState("");
  const query = filter.trim().toLowerCase();
  const shown = query
    ? project.markers.filter((marker) =>
        `${markerLabel(project, marker)} ${marker.note}`.toLowerCase().includes(query),
      )
    : project.markers;
  const add = () => onEdit(addMarker(project, snapToFrame(time, project.frame_rate)));

  if (project.markers.length === 0) {
    return (
      <EmptyState
        size="sm"
        title="No markers yet"
        description="Press M while playing to mark beats, lines or shots. Edits snap to them."
        action={
          <Button icon={iconFlag} size="sm" shortcut={SHORTCUTS.editorAddMarker} onClick={add}>
            Add a marker
          </Button>
        }
      />
    );
  }
  return (
    <>
      <div className="video-editor__marker-tools">
        <SearchInput
          label="Find a marker"
          clearLabel="Show every marker"
          placeholder="Find a marker"
          value={filter}
          onChange={setFilter}
        />
        <Tooltip content="At the playhead" shortcut={SHORTCUTS.editorAddMarker}>
          <Button icon={iconFlag} size="sm" onClick={add}>
            Add
          </Button>
        </Tooltip>
      </div>
      <ul className="video-editor__markers">
        {shown.map((marker) => (
          <MarkerRow
            key={marker.id}
            project={project}
            marker={marker}
            current={Math.abs(marker.time - time) < EPSILON}
            onSeek={onSeek}
            onEdit={onEdit}
          />
        ))}
      </ul>
      {shown.length === 0 && <Hint>No marker matches.</Hint>}
    </>
  );
}

function MarkerRow({
  project,
  marker,
  current,
  onSeek,
  onEdit,
}: {
  project: Project;
  marker: Marker;
  current: boolean;
  onSeek: (time: number) => void;
  onEdit: (result: EditResult) => void;
}) {
  const label = markerLabel(project, marker);
  return (
    <li className={classNames("video-editor__marker", current && "video-editor__marker--current")}>
      <IconButton
        icon={iconFlag}
        label={`Go to ${label}`}
        tooltip="Go there"
        size="sm"
        variant="ghost"
        className="video-editor__marker-go"
        onClick={() => onSeek(marker.time)}
      />
      <TimecodeField
        label={`Time of ${label}`}
        className="video-editor__marker-time"
        value={marker.time}
        frameRate={project.frame_rate}
        onCommit={(seconds) =>
          onEdit(
            updateMarker(project, marker.id, { time: snapToFrame(seconds, project.frame_rate) }),
          )
        }
      />
      <DraftInput
        className="video-editor__marker-name"
        value={marker.name}
        placeholder={label}
        maxLength={80}
        label={`Name of ${label}`}
        onCommit={(name) => onEdit(updateMarker(project, marker.id, { name: name.trim() }))}
      />
      <IconButton
        icon={iconX}
        label={`Remove ${label}`}
        tooltip={false}
        size="sm"
        variant="ghost"
        onClick={() => onEdit(removeMarker(project, marker.id))}
      />
      <DraftInput
        className="video-editor__marker-note"
        value={marker.note}
        placeholder="Note"
        maxLength={500}
        label={`Note on ${label}`}
        onCommit={(note) => onEdit(updateMarker(project, marker.id, { note }))}
      />
    </li>
  );
}

/** Typed freely and saved once, when left or on Enter, so a word is one undo step. */
function DraftInput({
  value,
  label,
  onCommit,
  ...rest
}: {
  value: string;
  label: string;
  className: string;
  placeholder: string;
  maxLength: number;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const cancelledRef = useRef(false);
  if (useChanged(value)) {
    setDraft(value);
  }
  return (
    <input
      {...rest}
      value={draft}
      aria-label={label}
      spellCheck={false}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        if (cancelledRef.current) {
          cancelledRef.current = false;
          return;
        }
        if (draft !== value) onCommit(draft);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          cancelledRef.current = true;
          setDraft(value);
          event.currentTarget.blur();
        }
      }}
    />
  );
}
