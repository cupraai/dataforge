import type { ReactNode } from "react";
import { PanelToggle } from "@/entities/project/ui/PanelToggle";
import { ProjectHeading } from "@/entities/project/ui/ProjectHeading";
import { ProjectSaveStatus } from "@/entities/project/ui/ProjectSaveStatus";
import type { StoredProjectState } from "@/entities/project/useStoredProject";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import type { TabListState } from "@/shared/hooks/useTabList";
import {
  iconBookImage,
  iconChevronDown,
  iconClapperboard,
  iconCopy,
  iconFolderOpen,
  iconKeyboard,
  iconPanelRight,
  iconPanelTop,
  iconTrash2,
} from "@/shared/icons";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";
import { TabList } from "@/shared/ui/TabList";
import type { Story } from "@/workspaces/studio/lib/story";
import type { StudioTab } from "@/workspaces/studio/lib/studioView";
import { RenderButton, type RenderPlans } from "./RenderButton";

export interface StudioProjectActions {
  onOpenProject: () => void;
  onDuplicate: () => void;
  /** Null before the first take. */
  onMakeVideo: (() => void) | null;
  /** Null before the first take, as its folder is made with it. */
  onShowFiles: (() => void) | null;
  onShortcuts: () => void;
  onDelete: () => void;
}

const TAB_LABELS: Record<StudioTab, string> = {
  prompts: "Prompts",
  focus: "Focus",
  story: "Story",
};

interface StudioTopBarProps {
  state: StoredProjectState<Story>;
  tabs: TabListState<StudioTab>;
  promptCount: number;
  onRename: (name: string) => void;
  onBack: () => void;
  shelfOpen: boolean;
  panelOpen: boolean;
  onToggleShelf: () => void;
  onTogglePanel: () => void;
  plans: RenderPlans;
  /** The app's Activity button. */
  activity?: ReactNode;
  project: StudioProjectActions;
}

export function StudioTopBar({
  state,
  tabs,
  promptCount,
  onRename,
  onBack,
  shelfOpen,
  panelOpen,
  onToggleShelf,
  onTogglePanel,
  plans,
  activity,
  project,
}: StudioTopBarProps) {
  return (
    <header className="studio__topbar">
      <ProjectHeading
        folder={state.folder}
        name={state.project.name}
        onRename={onRename}
        onBack={onBack}
      >
        <ProjectMenu actions={project} />
        <ProjectSaveStatus state={state} copyLabel="Save as a new project" />
      </ProjectHeading>
      <TabList
        tabs={tabs}
        label="Views"
        className="project-tabs"
        item={(id) => ({
          label: TAB_LABELS[id],
          count: id === "prompts" ? promptCount : undefined,
        })}
      />
      <div className="studio__topbar-end">
        <div className="panel-toggles" role="group" aria-label="Panels">
          <PanelToggle
            icon={iconPanelTop}
            name="references"
            open={shelfOpen}
            onToggle={onToggleShelf}
          />
          <PanelToggle
            icon={iconPanelRight}
            name={tabs.active === "focus" ? "prompt" : "render settings"}
            open={panelOpen}
            onToggle={onTogglePanel}
          />
        </div>
        {activity}
        <RenderButton plans={plans} />
      </div>
    </header>
  );
}

function ProjectMenu({ actions }: { actions: StudioProjectActions }) {
  const menu = usePopupMenu();
  const pick = (action: () => void) => () => {
    menu.close();
    action();
  };
  return (
    <div ref={menu.rootRef}>
      <IconButton
        icon={iconChevronDown}
        label="Project"
        size="sm"
        variant="ghost"
        {...menu.triggerProps}
      />
      <Menu menu={menu} label="Project" placement="bottom-start" className="project-menu">
        <MenuItem
          icon={iconBookImage}
          label="Open a project..."
          onSelect={pick(actions.onOpenProject)}
        />
        <MenuItem
          icon={iconCopy}
          label="Duplicate project"
          description="Keeps this one and continues in the copy"
          onSelect={pick(actions.onDuplicate)}
        />
        <MenuSeparator />
        <MenuItem
          icon={iconClapperboard}
          label="Make a video project"
          description="The takes in order, for the video editor"
          disabled={!actions.onMakeVideo}
          onSelect={pick(() => actions.onMakeVideo?.())}
        />
        <MenuItem
          icon={iconFolderOpen}
          label="Show the files"
          description="The takes, in their folder in the gallery"
          disabled={!actions.onShowFiles}
          onSelect={pick(() => actions.onShowFiles?.())}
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
          tone="danger"
          onSelect={pick(actions.onDelete)}
        />
      </Menu>
    </div>
  );
}
