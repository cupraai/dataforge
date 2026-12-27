import { useRef, useState, type ReactNode } from "react";
import { folderLeafName } from "@/features/folder/lib/folderPath";
import type { VideoProjectState } from "@/features/videoEditor/hooks/useVideoProject";
import type { MonitorMode } from "@/features/videoEditor/lib/sourceMonitor";
import { useChanged } from "@/shared/hooks/useChanged";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconArrowLeft,
  iconCheck,
  iconChevronDown,
  iconChevronRight,
  iconClapperboard,
  iconCopy,
  iconHistory,
  iconKeyboard,
  iconLoader2,
  iconPanelLeft,
  iconPanelRight,
  iconSettings,
  iconTrash2,
  iconCircleAlert,
  iconUpload,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";
import { Tooltip } from "@/shared/ui/Tooltip";

export interface ProjectActions {
  onOpenProject: () => void;
  onSettings: () => void;
  onDuplicate: () => void;
  onVersions: () => void;
  onShortcuts: () => void;
  onDelete: () => void;
}

interface EditorTopBarProps {
  state: VideoProjectState;
  mode: MonitorMode;
  onMode: (mode: MonitorMode) => void;
  /** The file picked in Media, which the monitor can show; null before the first pick. */
  sourceName: string | null;
  /** Files the timeline uses that are missing, changed or cannot be played. */
  problems: number;
  onFiles: () => void;
  browserOpen: boolean;
  inspectorOpen: boolean;
  onToggleBrowser: () => void;
  onToggleInspector: () => void;
  /** The app's Activity button. */
  activity?: ReactNode;
  project: ProjectActions;
  onExport: () => void;
  canExport: boolean;
  onBack: () => void;
}

/** Where the editor goes back to, what is open and saved, what the monitor shows, and Export. */
export function EditorTopBar({
  state,
  mode,
  onMode,
  sourceName,
  problems,
  onFiles,
  browserOpen,
  inspectorOpen,
  onToggleBrowser,
  onToggleInspector,
  activity,
  project,
  onExport,
  canExport,
  onBack,
}: EditorTopBarProps) {
  return (
    <header className="video-editor__topbar">
      <div className="video-editor__topbar-start">
        <IconButton icon={iconArrowLeft} label="Back to gallery" variant="ghost" onClick={onBack} />
        <button type="button" className="video-editor__folder" onClick={onBack}>
          {folderLeafName(state.folder)}
        </button>
        <Icon icon={iconChevronRight} className="video-editor__crumb-sep" />
        <ProjectName state={state} />
        <ProjectMenu saved={state.path !== null} actions={project} />
        <SaveStatus state={state} />
      </div>

      <SegmentedControl
        className="video-editor__monitor-switch"
        label="Monitor"
        value={mode}
        options={[
          { value: "timeline", label: "Timeline" },
          {
            value: "source",
            label: sourceName ?? "Source",
            hint: sourceName ? undefined : "Pick a file in Media to see it on its own",
            disabled: sourceName === null,
          },
        ]}
        onChange={onMode}
      />

      <div className="video-editor__topbar-end">
        {problems > 0 && (
          <Button
            icon={iconCircleAlert}
            variant="warning"
            size="sm"
            className="video-editor__problems"
            onClick={onFiles}
          >
            <span>
              {problems} {problems === 1 ? "file" : "files"}{" "}
              <span className="video-editor__problems-rest">to settle</span>
            </span>
          </Button>
        )}
        <div className="video-editor__panel-toggles" role="group" aria-label="Panels">
          <IconButton
            icon={iconPanelLeft}
            label={browserOpen ? "Hide Media" : "Show Media"}
            variant="ghost"
            className={classNames(!browserOpen && "video-editor__panel-off")}
            onClick={onToggleBrowser}
          />
          <IconButton
            icon={iconPanelRight}
            label={inspectorOpen ? "Hide the inspector" : "Show the inspector"}
            variant="ghost"
            className={classNames(!inspectorOpen && "video-editor__panel-off")}
            onClick={onToggleInspector}
          />
        </div>
        {activity}
        <Button
          icon={iconUpload}
          variant="primary"
          className="video-editor__export"
          aria-label="Export"
          onClick={onExport}
          disabled={!canExport}
        >
          <span className="video-editor__export-label">Export</span>
        </Button>
      </div>
    </header>
  );
}

/** Renamed in place; the edit lands as one undo step when the field is left. */
function ProjectName({ state }: { state: VideoProjectState }) {
  const { project } = state;
  const [name, setName] = useState(project.name);
  const cancelledRef = useRef(false);
  if (useChanged(project.name)) {
    setName(project.name);
  }
  return (
    <Tooltip content="Rename the project">
      <input
        className="video-editor__name"
        value={name}
        aria-label="Project name"
        maxLength={120}
        size={Math.min(28, Math.max(6, name.length))}
        spellCheck={false}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => {
          if (cancelledRef.current) {
            cancelledRef.current = false;
            return;
          }
          const trimmed = name.trim();
          if (trimmed && trimmed !== project.name) state.commit({ ...project, name: trimmed });
          else setName(project.name);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            cancelledRef.current = true;
            setName(project.name);
            event.currentTarget.blur();
          }
        }}
      />
    </Tooltip>
  );
}

function SaveStatus({ state }: { state: VideoProjectState }) {
  const { saveState, saveError } = state;
  const failed = saveState === "error" || saveState === "conflict";
  const labels: Record<VideoProjectState["saveState"], string> = {
    new: "Not saved yet",
    unsaved: "Saving...",
    saving: "Saving...",
    saved: "Saved",
    error: "Not saved",
    conflict: "Changed in another window",
  };
  const hint = saveState === "new" ? "It is saved with your first change" : saveError;
  return (
    <Tooltip content={hint ?? undefined}>
      <span
        className={classNames("video-editor__save", failed && "video-editor__save--failed")}
        role="status"
      >
        {failed ? (
          <Icon icon={iconCircleAlert} />
        ) : saveState === "saved" ? (
          <Icon icon={iconCheck} />
        ) : (
          saveState !== "new" && <Icon icon={iconLoader2} spin />
        )}
        <span className="video-editor__save-label">{labels[saveState]}</span>
        {saveState === "error" && (
          <Button size="sm" onClick={() => void state.flush()}>
            Try again
          </Button>
        )}
        {saveState === "conflict" && (
          <Button size="sm" onClick={() => void state.saveAsCopy()}>
            Save as a new draft
          </Button>
        )}
      </span>
    </Tooltip>
  );
}

function ProjectMenu({ saved, actions }: { saved: boolean; actions: ProjectActions }) {
  const menu = usePopupMenu();
  const { close, rootRef, triggerProps } = menu;
  const pick = (action: () => void) => () => {
    close();
    action();
  };
  return (
    <div ref={rootRef}>
      <IconButton
        icon={iconChevronDown}
        label="Project"
        size="sm"
        variant="ghost"
        {...triggerProps}
      />
      <Menu
        menu={menu}
        label="Project"
        placement="bottom-start"
        className="video-editor__project-menu"
      >
        <MenuItem
          icon={iconClapperboard}
          label="Open a project..."
          onSelect={pick(actions.onOpenProject)}
        />
        <MenuItem
          icon={iconSettings}
          label="Project settings..."
          onSelect={pick(actions.onSettings)}
        />
        <MenuItem
          icon={iconHistory}
          label="Versions..."
          description={saved ? undefined : "Not saved yet"}
          disabled={!saved}
          onSelect={pick(actions.onVersions)}
        />
        <MenuItem
          icon={iconCopy}
          label="Duplicate project"
          description="Keeps this one and continues in the copy"
          onSelect={pick(actions.onDuplicate)}
        />
        <MenuSeparator />
        <MenuItem
          icon={iconKeyboard}
          label="Shortcuts"
          trailing={<ShortcutKeys shortcut={SHORTCUTS.shortcuts} />}
          onSelect={pick(actions.onShortcuts)}
        />
        <MenuSeparator />
        <MenuItem
          icon={iconTrash2}
          label="Delete project..."
          description={saved ? undefined : "Not saved yet, so nothing to delete"}
          tone="danger"
          disabled={!saved}
          onSelect={pick(actions.onDelete)}
        />
      </Menu>
    </div>
  );
}
