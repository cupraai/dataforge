import { useCallback, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AutomationActions } from "@/features/automation/lib/automationActions";
import { openFolderInExplorer } from "@/features/folder/api/folders";
import { BreadcrumbCrumbMenu } from "@/features/folder/components/BreadcrumbCrumbMenu";
import { BreadcrumbDriveMenu } from "@/features/folder/components/BreadcrumbDriveMenu";
import { FolderNoteDialog } from "@/features/folder/components/FolderNoteDialog";
import {
  useFolderFavorites,
  useToggleFolderFavorite,
} from "@/features/folder/hooks/useFolderFavorites";
import { useFolderPrefetch } from "@/features/folder/hooks/useFolderPrefetch";
import { useHiddenFolders } from "@/features/folder/hooks/useHiddenFolders";
import { useOpenFolderInNewTab } from "@/features/folder/hooks/useOpenFolderInNewTab";
import { driveRootOf } from "@/features/folder/lib/drives";
import { FOLDER_TABS, type FolderTab } from "@/features/folder/lib/folderHistory";
import { folderPathsEqual } from "@/features/folder/lib/folderPath";
import { folderChildrenQueryOptions } from "@/features/folder/lib/folderQuery";
import { visibleFolders } from "@/features/folder/lib/hiddenFolders";
import { WorkflowsMenuContent } from "@/features/workflows/components/WorkflowsMenu";
import { formatApiError } from "@/shared/api/http";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { useTabList } from "@/shared/hooks/useTabList";
import {
  iconArrowUpRight,
  iconChevronDown,
  iconChevronRight,
  iconCopy,
  iconFolder,
  iconHeart,
  iconLoader2,
  iconPanelLeft,
  iconPencilLine,
  iconPlay,
  iconStickyNote,
  iconStickyNotePlus,
  iconTrash2,
  iconUpload,
  iconZap,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { fileManagerName } from "@/shared/lib/platform";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { useNotify } from "@/shared/notifications/notifications";
import type { Breadcrumb, FolderResponse } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuGroup, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { TabList } from "@/shared/ui/TabList";
import { Tooltip } from "@/shared/ui/Tooltip";
import { ActivityButton } from "./ActivityButton";
import { ToolsMenuItems } from "./WorkspaceActions";

interface TopBarProps {
  folder: FolderResponse | null;
  folderNotFound?: boolean;
  starredView?: boolean;
  refreshing?: boolean;
  sidebarOpen: boolean;
  onShowSidebar: () => void;
  activeTab: FolderTab;
  onSelectTab: (tab: FolderTab) => void;
  fileCount: number;
  reviewCount: number;
  onNavigate: (path: string) => void;
  onOpenQuickActions: () => void;
  automation: AutomationActions;
  onImportFiles?: (files: File[]) => void;
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
}

const TAB_LABELS: Record<FolderTab, string> = {
  files: "Files",
  review: "Review",
  statistics: "Statistics",
  instructions: "Instructions",
};

function CollapsedAncestorsMenu({
  crumbs,
  onNavigate,
}: {
  crumbs: readonly Breadcrumb[];
  onNavigate: (path: string) => void;
}) {
  const menu = usePopupMenu();
  const prefetch = useFolderPrefetch();
  const openInNewTab = useOpenFolderInNewTab();

  return (
    <span className="top-bar__ancestor">
      <div ref={menu.rootRef} className="top-bar__ellipsis-wrap">
        <Tooltip content="Parent folders">
          <button
            type="button"
            className="top-bar__ancestor-btn top-bar__ellipsis"
            aria-label="Parent folders"
            {...menu.triggerProps}
          >
            …
          </button>
        </Tooltip>
        <Menu menu={menu} label="Parent folders" placement="bottom-start" className="top-bar__menu">
          {crumbs.map((crumb) => (
            <MenuItem
              key={crumb.path}
              icon={iconFolder}
              label={crumb.name}
              onSelect={() => {
                menu.close();
                onNavigate(crumb.path);
              }}
              {...prefetch(crumb.path)}
              {...openInNewTab(crumb.path)}
            />
          ))}
        </Menu>
      </div>
      <Icon icon={iconChevronRight} className="top-bar__sep" />
    </span>
  );
}

function FolderMenu({
  folder,
  folderNotFound,
  onNavigate,
  onEditNote,
  onTriggerImport,
  onRenameFolder,
  onDeleteFolder,
}: {
  folder: FolderResponse;
  folderNotFound: boolean;
  onNavigate: (path: string) => void;
  onEditNote: () => void;
  onTriggerImport?: () => void;
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
}) {
  const menu = usePopupMenu();
  const { open, close, rootRef, triggerProps } = menu;
  const notify = useNotify();
  const prefetch = useFolderPrefetch();
  const openInNewTab = useOpenFolderInNewTab();
  const { hideHidden } = useHiddenFolders();
  const favorites = useFolderFavorites().data ?? [];
  const toggleFavorite = useToggleFolderFavorite();
  const isFavorite = favorites.some((entry) => folderPathsEqual(entry.path, folder.path));

  const siblingsPath = folder.parent ?? folder.path;
  const childrenQuery = useQuery({
    ...folderChildrenQueryOptions(siblingsPath),
    enabled: open && !folderNotFound,
  });
  const siblings = childrenQuery.data
    ? visibleFolders(childrenQuery.data, hideHidden).filter(
        (entry) => !folderPathsEqual(entry.path, folder.path),
      )
    : [];

  const currentCrumb = folder.breadcrumbs[folder.breadcrumbs.length - 1];
  const currentName = currentCrumb?.name ?? folder.path;

  const copyPath = useCallback(() => {
    if (folderNotFound) return;
    void navigator.clipboard.writeText(folder.path).then(
      () => notify({ variant: "success", message: "Folder path copied." }),
      () => notify({ variant: "danger", message: "Could not copy the folder path." }),
    );
  }, [folder.path, folderNotFound, notify]);

  const revealInExplorer = useCallback(() => {
    if (folderNotFound) return;
    void openFolderInExplorer(folder.path).catch((error: unknown) => {
      notify({ variant: "danger", message: formatApiError(error) });
    });
  }, [folder.path, folderNotFound, notify]);

  return (
    <div ref={rootRef} className="top-bar__here-wrap">
      <button
        type="button"
        className={classNames("top-bar__here", folderNotFound && "top-bar__here--not-found")}
        aria-current="page"
        {...openInNewTab(folder.path)}
        {...triggerProps}
      >
        <h1 className="top-bar__title">{currentName}</h1>
        <Icon icon={iconChevronDown} className="top-bar__here-chevron" />
      </button>

      <Menu menu={menu} label="Folder menu" placement="bottom-start" className="top-bar__menu">
        <MenuItem
          icon={iconCopy}
          label="Copy folder path"
          disabled={folderNotFound}
          onSelect={() => {
            close();
            copyPath();
          }}
        />
        <MenuItem
          icon={iconArrowUpRight}
          label={`Open in ${fileManagerName()}`}
          disabled={folderNotFound}
          onSelect={() => {
            close();
            revealInExplorer();
          }}
        />
        <MenuItem
          icon={iconHeart}
          label={isFavorite ? "Unfavorite folder" : "Favorite folder"}
          disabled={folderNotFound || toggleFavorite.isPending}
          onSelect={() => {
            close();
            toggleFavorite.mutate(
              { path: folder.path, isFavorite },
              { onError: (error) => notify({ variant: "danger", message: formatApiError(error) }) },
            );
          }}
        />
        <MenuSeparator />
        <MenuItem
          icon={folder.note ? iconStickyNote : iconStickyNotePlus}
          label={folder.note ? "Edit note" : "Add note"}
          disabled={folderNotFound}
          onSelect={() => {
            close();
            onEditNote();
          }}
        />
        {onTriggerImport && (
          <MenuItem
            icon={iconUpload}
            label="Import files"
            disabled={folderNotFound}
            onSelect={() => {
              close();
              onTriggerImport();
            }}
          />
        )}
        {onRenameFolder && (
          <MenuItem
            icon={iconPencilLine}
            label="Rename folder"
            onSelect={() => {
              close();
              onRenameFolder();
            }}
          />
        )}
        {onDeleteFolder && (
          <MenuItem
            icon={iconTrash2}
            label="Delete folder"
            onSelect={() => {
              close();
              onDeleteFolder();
            }}
          />
        )}
        {siblings.length > 0 && (
          <MenuGroup label={folder.parent ? "Folders beside this one" : "Folders in here"}>
            {siblings.map((sibling) => (
              <MenuItem
                key={sibling.path}
                icon={iconFolder}
                label={sibling.name}
                onSelect={() => {
                  close();
                  onNavigate(sibling.path);
                }}
                {...prefetch(sibling.path)}
                {...openInNewTab(sibling.path)}
              />
            ))}
          </MenuGroup>
        )}
      </Menu>
    </div>
  );
}

function RunJobSplitButton({ panel }: { panel: AutomationActions }) {
  const jobsMenu = usePopupMenu();
  const workflowsMenu = usePopupMenu();
  const { startingWorkflow } = panel.workflows;

  return (
    <div className="top-bar__split">
      <div ref={jobsMenu.rootRef} className="top-bar__split-main">
        <Button
          variant="primary"
          icon={iconPlay}
          className="top-bar__split-main-btn"
          {...jobsMenu.triggerProps}
        >
          Run job
        </Button>
        <Menu menu={jobsMenu} label="Tools" placement="bottom-end" className="workspace-tools">
          <ToolsMenuItems
            panel={panel}
            onPick={() => {
              jobsMenu.rootRef.current?.querySelector("button")?.focus();
              jobsMenu.close();
            }}
          />
        </Menu>
      </div>

      <div ref={workflowsMenu.rootRef} className="top-bar__split-more">
        <Tooltip content="Workflows">
          <Button
            variant="primary"
            iconOnly
            className="top-bar__split-more-btn"
            aria-label="Workflows"
            aria-busy={startingWorkflow ? true : undefined}
            {...workflowsMenu.triggerProps}
          >
            <Icon
              icon={startingWorkflow ? iconLoader2 : iconChevronDown}
              spin={Boolean(startingWorkflow)}
              className="button__icon"
            />
          </Button>
        </Tooltip>
        <Menu
          menu={workflowsMenu}
          label="Workflows"
          placement="bottom-end"
          className="workspace-workflows"
        >
          <WorkflowsMenuContent
            actions={panel.workflows}
            scope={panel.reviewScope}
            close={workflowsMenu.close}
          />
        </Menu>
      </div>
    </div>
  );
}

export function TopBar({
  folder,
  folderNotFound = false,
  starredView = false,
  refreshing = false,
  sidebarOpen,
  onShowSidebar,
  activeTab,
  onSelectTab,
  fileCount,
  reviewCount,
  onNavigate,
  onOpenQuickActions,
  automation,
  onImportFiles,
  onRenameFolder,
  onDeleteFolder,
}: TopBarProps) {
  const prefetch = useFolderPrefetch();
  const openInNewTab = useOpenFolderInNewTab();
  const [editingNote, setEditingNote] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const compactQuick = useMediaQuery("(max-width: 1360px)");
  const tabs = useTabList(FOLDER_TABS, activeTab, onSelectTab);

  const onDrive = folder ? driveRootOf(folder.path) !== null || folder.path.startsWith("/") : false;
  const ancestors = folder ? folder.breadcrumbs.slice(0, -1) : [];
  const collapseAncestors = ancestors.length > 2;
  const leadingAncestor = collapseAncestors ? ancestors[0] : null;
  const collapsedAncestors = collapseAncestors ? ancestors.slice(1, -1) : [];
  const trailingAncestors = collapseAncestors ? [ancestors[ancestors.length - 1]] : ancestors;

  const renderAncestor = (crumb: Breadcrumb, nextPath: string | undefined) => (
    <span key={crumb.path} className="top-bar__ancestor">
      <button
        type="button"
        className="top-bar__ancestor-btn"
        onClick={() => onNavigate(crumb.path)}
        {...prefetch(crumb.path)}
        {...openInNewTab(crumb.path)}
      >
        {crumb.name}
      </button>
      <BreadcrumbCrumbMenu
        folderPath={crumb.path}
        label={crumb.name}
        activeChildPath={nextPath}
        onNavigate={onNavigate}
      />
    </span>
  );

  return (
    <header className="top-bar">
      {!sidebarOpen && (
        <IconButton
          icon={iconPanelLeft}
          label="Show sidebar"
          shortcut={SHORTCUTS.toggleSidebar}
          variant="ghost"
          onClick={onShowSidebar}
        />
      )}

      {starredView ? (
        <div className="top-bar__crumbs">
          <h1 className="top-bar__title">Starred</h1>
        </div>
      ) : folder ? (
        <nav className="top-bar__crumbs" aria-label="Folder path">
          {onDrive && <BreadcrumbDriveMenu currentFolder={folder.path} onNavigate={onNavigate} />}
          {leadingAncestor && renderAncestor(leadingAncestor, ancestors[1]?.path)}
          {collapsedAncestors.length > 0 && (
            <CollapsedAncestorsMenu crumbs={collapsedAncestors} onNavigate={onNavigate} />
          )}
          {trailingAncestors.map((crumb, index) => {
            const fullIndex = collapseAncestors ? ancestors.length - 1 : index;
            return renderAncestor(crumb, folder.breadcrumbs[fullIndex + 1]?.path);
          })}
          <FolderMenu
            folder={folder}
            folderNotFound={folderNotFound}
            onNavigate={onNavigate}
            onEditNote={() => setEditingNote(true)}
            onTriggerImport={onImportFiles ? () => fileInputRef.current?.click() : undefined}
            onRenameFolder={onRenameFolder}
            onDeleteFolder={onDeleteFolder}
          />
        </nav>
      ) : null}

      {!starredView && folder && (
        <TabList
          tabs={tabs}
          label="Folder views"
          className="top-bar__tabs"
          item={(id) => ({
            label: TAB_LABELS[id],
            count: id === "files" ? fileCount : id === "review" ? reviewCount : undefined,
            countTone: id === "review" ? "attn" : undefined,
          })}
        />
      )}

      <span className="top-bar__grow" aria-hidden="true" />

      <Tooltip content="Quick actions" shortcut={SHORTCUTS.commandPalette} disabled={!compactQuick}>
        <Button
          icon={iconZap}
          shortcut={SHORTCUTS.commandPalette}
          className="top-bar__quick"
          aria-label="Quick actions"
          onClick={onOpenQuickActions}
        >
          <span className="top-bar__quick-label">Quick actions</span>
        </Button>
      </Tooltip>

      <ActivityButton />

      {!starredView && folder && <RunJobSplitButton panel={automation} />}

      {refreshing && (
        <div
          className="top-bar__refresh"
          role="status"
          aria-label={folder ? "Refreshing folder" : "Refreshing starred files"}
        />
      )}

      {onImportFiles && (
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          onChange={(event) => {
            const files = event.target.files ? Array.from(event.target.files) : [];
            event.target.value = "";
            if (files.length > 0) onImportFiles(files);
          }}
        />
      )}

      {editingNote && folder && (
        <FolderNoteDialog
          key={folder.path}
          folderPath={folder.path}
          initialText={folder.note}
          onClose={() => setEditingNote(false)}
        />
      )}
    </header>
  );
}
