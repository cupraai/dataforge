import { useCallback, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AutomationActions } from "@/entities/operation/automationActions";
import {
  COPY_FOLDER_PATH_COMMAND,
  DELETE_FOLDER_COMMAND,
  FAVORITE_FOLDER_COMMAND,
  OPEN_IN_EXPLORER_COMMAND,
  RENAME_FOLDER_COMMAND,
  UNFAVORITE_FOLDER_COMMAND,
} from "@/features/files/folderCommands";
import { resolveCommand } from "@/shared/commands/command";
import { openFolderInExplorer } from "@/entities/folder/api/folders";
import { BreadcrumbDriveMenu } from "@/features/files/BreadcrumbDriveMenu";
import { FolderNoteDialog } from "@/features/files/FolderNoteDialog";
import { useFolderFavorites, useToggleFolderFavorite } from "@/entities/folder/useFolderFavorites";
import { useFolderPrefetch } from "@/entities/folder/useFolderPrefetch";
import { useHiddenFolders } from "@/entities/folder/useHiddenFolders";
import { useOpenFolderInNewTab } from "@/entities/folder/useOpenFolderInNewTab";
import { driveRootOf } from "@/entities/folder/drives";
import { FOLDER_TABS, type FolderTab } from "@/entities/navigation/folderHistory";
import { folderPathsEqual } from "@/shared/lib/folderPath";
import { folderChildrenQueryOptions } from "@/entities/folder/folderQuery";
import { visibleFolders } from "@/entities/folder/hiddenFolders";
import { WorkflowsMenuContent } from "@/features/operations/workflows/WorkflowsMenu";
import { formatApiError } from "@/shared/api/http";
import { useDelayedFlag } from "@/shared/hooks/useDelayedFlag";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { useTabList } from "@/shared/hooks/useTabList";
import {
  iconChevronDown,
  iconChevronRight,
  iconFolder,
  iconHeart,
  iconLoader2,
  iconPanelLeft,
  iconPlay,
  iconStickyNote,
  iconStickyNotePlus,
  iconImport,
  iconZap,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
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
  /** Findings in the whole folder, while a selection, search or filter leaves some out. */
  reviewTotal?: number;
  onNavigate: (path: string) => void;
  onOpenQuickActions: () => void;
  automation: AutomationActions;
  onImportFiles?: (files: File[]) => void;
  onRenameFolder?: () => void;
  onDeleteFolder?: () => void;
}

/** Wait before showing the top-bar refresh sweep so quick reloads do not flicker. */
export const REFRESH_INDICATOR_DELAY_MS = 250;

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

  const copyPath = useCallback(
    (path: string) => {
      void navigator.clipboard.writeText(path).then(
        () => notify({ variant: "success", message: "Folder path copied." }),
        () => notify({ variant: "danger", message: "Could not copy the folder path." }),
      );
    },
    [notify],
  );

  const revealInExplorer = useCallback(
    (path: string) => {
      void openFolderInExplorer(path).catch((error: unknown) => {
        notify({ variant: "danger", message: formatApiError(error) });
      });
    },
    [notify],
  );

  const toggleFavoriteAction = useCallback(() => {
    toggleFavorite.mutate(
      { path: folder.path, isFavorite },
      { onError: (error) => notify({ variant: "danger", message: formatApiError(error) }) },
    );
  }, [folder.path, isFavorite, notify, toggleFavorite]);

  const folderCommandContext = {
    folderFound: !folderNotFound,
    isFavorite,
    favoriteBusy: toggleFavorite.isPending,
    missingBehavior: "disable" as const,
    onRenameFolder,
    onDeleteFolder,
    onToggleFavorite: toggleFavoriteAction,
  };
  const folderPathContext = {
    folderPath: folder.path,
    folderFound: !folderNotFound,
    missingBehavior: "disable" as const,
    onCopyPath: copyPath,
    onRevealInExplorer: revealInExplorer,
  };
  const copyPathCommand = resolveCommand(COPY_FOLDER_PATH_COMMAND, folderPathContext);
  const revealCommand = resolveCommand(OPEN_IN_EXPLORER_COMMAND, folderPathContext);
  const favoriteCommand = resolveCommand(
    isFavorite ? UNFAVORITE_FOLDER_COMMAND : FAVORITE_FOLDER_COMMAND,
    folderCommandContext,
  );
  const renameCommand = resolveCommand(RENAME_FOLDER_COMMAND, folderCommandContext);
  const deleteCommand = resolveCommand(DELETE_FOLDER_COMMAND, folderCommandContext);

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
        {copyPathCommand && (
          <MenuItem
            icon={copyPathCommand.icon}
            label={copyPathCommand.label}
            disabled={copyPathCommand.disabled}
            onSelect={() => {
              close();
              copyPathCommand.run();
            }}
          />
        )}
        {revealCommand && (
          <MenuItem
            icon={revealCommand.icon}
            label={revealCommand.label}
            disabled={revealCommand.disabled}
            onSelect={() => {
              close();
              revealCommand.run();
            }}
          />
        )}
        {favoriteCommand && (
          <MenuItem
            icon={iconHeart}
            label={favoriteCommand.label}
            disabled={favoriteCommand.disabled}
            onSelect={() => {
              close();
              favoriteCommand.run();
            }}
          />
        )}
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
            icon={iconImport}
            label="Import files"
            disabled={folderNotFound}
            onSelect={() => {
              close();
              onTriggerImport();
            }}
          />
        )}
        {renameCommand && (
          <MenuItem
            icon={renameCommand.icon}
            label={renameCommand.label}
            disabled={renameCommand.disabled}
            onSelect={() => {
              close();
              renameCommand.run();
            }}
          />
        )}
        {deleteCommand && (
          <MenuItem
            icon={deleteCommand.icon}
            label={deleteCommand.label}
            disabled={deleteCommand.disabled}
            onSelect={() => {
              close();
              deleteCommand.run();
            }}
          />
        )}
        {siblings.length > 0 && <MenuSeparator />}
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
  const workflowsMenu = usePopupMenu();
  const { startingWorkflow } = panel.workflows;

  return (
    <div className="top-bar__split">
      <div className="top-bar__split-main">
        <Button
          variant="primary"
          icon={iconPlay}
          className="top-bar__split-main-btn"
          disabled={!panel.startContext.hasFolder || panel.startContext.starting}
          onClick={() => panel.onOpenJobSheet?.()}
        >
          Run job
        </Button>
      </div>

      <div ref={workflowsMenu.rootRef} className="top-bar__split-more">
        <Tooltip content="Workflows">
          <Button
            variant="primary"
            iconOnly
            className="top-bar__split-more-btn"
            aria-label="Workflows"
            aria-busy={startingWorkflow ? true : undefined}
            disabled={!panel.startContext.hasFolder}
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
            hasFolder={panel.startContext.hasFolder}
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
  reviewTotal,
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
  const showRefresh = useDelayedFlag(refreshing, REFRESH_INDICATOR_DELAY_MS);
  const isTabDisabled = useCallback(
    (id: FolderTab) => folderNotFound && id !== "files",
    [folderNotFound],
  );
  const tabs = useTabList(FOLDER_TABS, activeTab, onSelectTab, "horizontal", isTabDisabled);

  const onDrive = folder ? driveRootOf(folder.path) !== null || folder.path.startsWith("/") : false;
  // The drive's icon stands for its root; the other parents above the last two fold away.
  const parents = folder ? folder.breadcrumbs.slice(0, -1) : [];
  const root = onDrive && parents.length > 1 ? parents[0] : null;
  const ancestors = root ? parents.slice(1) : parents;
  const shownAncestors = ancestors.length > 2 ? ancestors.slice(-1) : ancestors;
  const collapsedAncestors = root
    ? ancestors.length > 2
      ? [root, ...ancestors.slice(0, -1)]
      : []
    : ancestors.slice(0, ancestors.length - shownAncestors.length);

  const renderAncestor = (crumb: Breadcrumb) => (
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
      <Icon icon={iconChevronRight} className="top-bar__sep" />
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
          {collapsedAncestors.length > 0 && (
            <CollapsedAncestorsMenu crumbs={collapsedAncestors} onNavigate={onNavigate} />
          )}
          {shownAncestors.map(renderAncestor)}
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
            disabled: isTabDisabled(id),
            count: folderNotFound
              ? undefined
              : id === "files"
                ? fileCount
                : id === "review"
                  ? reviewCount
                  : undefined,
            total: folderNotFound ? undefined : id === "review" ? reviewTotal : undefined,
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

      {showRefresh && (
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
