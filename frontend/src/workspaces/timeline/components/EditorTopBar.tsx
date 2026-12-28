import type { ReactNode } from "react";
import { PanelToggle } from "@/entities/project/ui/PanelToggle";
import { ProjectHeading } from "@/entities/project/ui/ProjectHeading";
import { ProjectSaveStatus } from "@/entities/project/ui/ProjectSaveStatus";
import type { VideoProjectState } from "@/workspaces/timeline/hooks/useVideoProject";
import type { MonitorMode } from "@/workspaces/timeline/lib/sourceMonitor";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconChevronDown,
  iconClapperboard,
  iconCopy,
  iconHistory,
  iconKeyboard,
  iconPanelLeft,
  iconPanelRight,
  iconSettings,
  iconTrash2,
  iconCircleAlert,
  iconUpload,
} from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";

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
      <ProjectHeading
        folder={state.folder}
        name={state.project.name}
        onRename={(name) => state.commit({ ...state.project, name })}
        onBack={onBack}
      >
        <ProjectMenu saved={state.path !== null} actions={project} />
        <ProjectSaveStatus state={state} copyLabel="Save as a new draft" />
      </ProjectHeading>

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
        <div className="panel-toggles" role="group" aria-label="Panels">
          <PanelToggle
            icon={iconPanelLeft}
            name="Media"
            open={browserOpen}
            onToggle={onToggleBrowser}
          />
          <PanelToggle
            icon={iconPanelRight}
            name="the inspector"
            open={inspectorOpen}
            onToggle={onToggleInspector}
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
      <Menu menu={menu} label="Project" placement="bottom-start" className="project-menu">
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
