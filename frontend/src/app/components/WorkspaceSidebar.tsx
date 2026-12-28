import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFavoriteDragOrder } from "@/features/files/useFavoriteDragOrder";
import { useFolderFavorites, useToggleFolderFavorite } from "@/entities/folder/useFolderFavorites";
import { useOpenFolderInNewTab } from "@/entities/folder/useOpenFolderInNewTab";
import { folderLeafName, folderPathsEqual, foldersMatch } from "@/shared/lib/folderPath";
import {
  forgetRecentFolder,
  getRecentFoldersForPicker,
  touchRecentFolder,
} from "@/entities/folder/folderPreferences";
import { folderCountsQueryOptions, folderKeys } from "@/entities/folder/folderQuery";
import { splitModels } from "@/entities/asset/model/models";
import { countCaptioned } from "@/entities/folder/query";
import { starredQueryOptions } from "@/entities/folder/starredQuery";
import type { AnvilBuddyAnimation } from "@/shared/anvilBuddy/plays";
import { SIDEBAR_IDLES, SNOWFALL_IDLES } from "@/shared/anvilBuddy/scenes";
import { useAnvilBuddyAnimation } from "@/shared/anvilBuddy/useAnvilBuddyAnimation";
import { formatApiError } from "@/shared/api/http";
import { useEscapeKey } from "@/shared/hooks/useEscapeKey";
import {
  iconBookImage,
  iconClapperboard,
  iconFolderPlus,
  iconHeart,
  iconPanelLeft,
  iconSettings,
  iconStar,
  iconX,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { ariaKeyShortcuts, SHORTCUTS } from "@/shared/lib/shortcuts";
import { useNotify } from "@/shared/notifications/notifications";
import { useUiSettings } from "@/entities/preferences/uiPreferences";
import type { FolderResponse, Subfolder } from "@/shared/types";
import { AnvilBuddy } from "@/shared/ui/AnvilBuddy";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Ring } from "@/shared/ui/Ring";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";
import { Tooltip } from "@/shared/ui/Tooltip";

export interface FolderCoverageStats {
  total: number;
  captioned: number;
}

interface WorkspaceSidebarProps {
  open: boolean;
  overlay: boolean;
  onHide: () => void;
  currentFolder?: string;
  /** Exact media & caption counts for the open folder. */
  currentFolderStats?: FolderCoverageStats;
  /** Immediate subfolders of the open folder (carry recount stats once loaded). */
  currentSubfolders?: readonly Subfolder[];
  /** Folder paths that currently have an active job running or queued. */
  activeJobFolders?: readonly string[];
  /** What the anvil buddy plays now and then because of a running job. */
  buddyWork?: readonly AnvilBuddyAnimation[];
  onNavigate: (path?: string) => void;
  onCreateFolder: () => void;
  onOpenSettings: () => void;
  onOpenStarred: () => void;
  /** The Starred gallery is open. */
  starredActive?: boolean;
  /** Starts an empty project in the open folder; off while no folder is open. */
  onOpenVideoEditor: () => void;
  /** Asks for a new story project in the open folder; off while no folder is open. */
  onNewStudioProject: () => void;
  projectsDisabled: boolean;
  createDisabled: boolean;
}

const NO_SUBFOLDERS: readonly Subfolder[] = [];
const NO_ACTIVE_FOLDERS: readonly string[] = [];

function SidebarBrand({ buddyWork }: Pick<WorkspaceSidebarProps, "buddyWork">) {
  const { gallerySnowfall } = useUiSettings();
  const buddy = useAnvilBuddyAnimation({
    idles: gallerySnowfall ? SNOWFALL_IDLES : SIDEBAR_IDLES,
    work: buddyWork,
  });

  return (
    <strong className="workspace-sidebar__brand">
      <AnvilBuddy {...buddy} className="workspace-sidebar__anvil-buddy" />
      <span>DataForge</span>
    </strong>
  );
}

export function WorkspaceSidebar({
  open,
  overlay,
  onHide,
  currentFolder,
  currentFolderStats,
  currentSubfolders = NO_SUBFOLDERS,
  activeJobFolders = NO_ACTIVE_FOLDERS,
  buddyWork,
  onNavigate,
  onCreateFolder,
  onOpenSettings,
  onOpenStarred,
  starredActive = false,
  onOpenVideoEditor,
  onNewStudioProject,
  projectsDisabled,
  createDisabled,
}: WorkspaceSidebarProps) {
  useEscapeKey(onHide, open && overlay);
  const queryClient = useQueryClient();
  const favorites = useFolderFavorites().data ?? [];
  const toggleFavorite = useToggleFolderFavorite();
  const { dragProps, dragMark } = useFavoriteDragOrder(favorites);
  const notify = useNotify();
  const openInNewTab = useOpenFolderInNewTab();
  // The recent list lives in storage, outside React state; bumping this re-reads it.
  const [, setRecentRevision] = useState(0);

  const recent = getRecentFoldersForPicker(
    currentFolder ?? "",
    favorites.map((entry) => entry.path),
  );
  const listedPaths = [...favorites.map((entry) => entry.path), ...recent];
  const counts = useQuery({
    ...folderCountsQueryOptions(listedPaths),
    enabled: open && listedPaths.length > 0,
  }).data;
  const starred = useQuery({ ...starredQueryOptions(), enabled: open }).data;
  const starredCount = starred ? splitModels(starred.items).media.length : null;

  if (!open) return null;

  const closeIfOverlay = () => {
    if (overlay) onHide();
  };

  const resolveStats = (path: string): FolderCoverageStats | null => {
    if (currentFolder && foldersMatch(path, currentFolder) && currentFolderStats) {
      return currentFolderStats;
    }
    const sub = currentSubfolders.find((entry) => foldersMatch(entry.path, path));
    if (sub && sub.file_count != null) {
      return { total: sub.file_count, captioned: sub.captioned_count ?? 0 };
    }
    const cached = queryClient.getQueryData<FolderResponse>(folderKeys.folder(path));
    if (cached) {
      const { media } = splitModels(cached.items);
      return { total: media.length, captioned: countCaptioned(media) };
    }
    const counted = counts?.find((entry) => foldersMatch(entry.path, path));
    return counted ? { total: counted.file_count, captioned: counted.captioned_count } : null;
  };

  const isFolderBusy = (path: string) =>
    activeJobFolders.some((jobFolder) => foldersMatch(jobFolder, path));

  const favoriteDragProps = (index: number): ButtonHTMLAttributes<HTMLButtonElement> => {
    const mark = dragMark(index);
    return {
      ...dragProps(index),
      className: classNames(mark && `workspace-sidebar__folder--${mark}`),
    };
  };

  const setFavorite = (path: string, isFavorite: boolean) => {
    // An unfavorited folder drops to the recent list rather than vanishing from the sidebar.
    if (isFavorite) {
      touchRecentFolder(path);
      setRecentRevision((revision) => revision + 1);
    }
    toggleFavorite.mutate(
      { path, isFavorite },
      { onError: (error) => notify({ variant: "danger", message: formatApiError(error) }) },
    );
  };

  const rowAction = (label: string, icon: AppIcon, onClick: () => void, active = false) => (
    <IconButton
      key={label}
      icon={icon}
      label={label}
      tooltip={false}
      size="xs"
      variant="ghost"
      className={classNames(active && "workspace-sidebar__row-action--active")}
      onClick={onClick}
    />
  );

  const folderRow = (key: string, button: ReactNode, actions: ReactNode[]) => (
    <div
      key={key}
      className={classNames(
        "workspace-sidebar__row",
        actions.length > 1 && "workspace-sidebar__row--two-actions",
      )}
    >
      {button}
      <div className="workspace-sidebar__row-actions">{actions}</div>
    </div>
  );

  const folderButton = (
    path: string,
    name: string,
    { className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> = {},
  ) => {
    const active = !starredActive && folderPathsEqual(path, currentFolder ?? "");
    const busy = isFolderBusy(path);
    const stats = resolveStats(path);
    const coverage = stats && stats.total > 0 ? stats.captioned / stats.total : 0;

    return (
      <Tooltip content={path} placement="right" bubbleClassName="workspace-sidebar-path-tip">
        <button
          {...props}
          {...openInNewTab(path)}
          type="button"
          aria-label={name}
          aria-current={active ? "page" : undefined}
          className={classNames(
            "workspace-sidebar__nav",
            "workspace-sidebar__folder",
            active && "workspace-sidebar__nav--active",
            className,
          )}
          onClick={() => {
            onNavigate(path);
            closeIfOverlay();
          }}
        >
          <Ring
            value={coverage}
            busy={busy}
            className={classNames(
              "workspace-sidebar__ring",
              stats === null && !busy && "workspace-sidebar__ring--unknown",
            )}
          />
          <span className="workspace-sidebar__label">{name}</span>
          {stats !== null && (
            <em className="workspace-sidebar__count">{formatCount(stats.total)}</em>
          )}
        </button>
      </Tooltip>
    );
  };

  return (
    <>
      {overlay && (
        <button
          type="button"
          className="workspace-sidebar__backdrop"
          aria-hidden="true"
          tabIndex={-1}
          onClick={onHide}
        />
      )}
      <aside
        className={classNames("workspace-sidebar", overlay && "workspace-sidebar--overlay")}
        aria-label="Folder navigation"
      >
        <div className="workspace-sidebar__heading">
          <SidebarBrand buddyWork={buddyWork} />
          <IconButton
            icon={iconPanelLeft}
            label="Hide sidebar"
            shortcut={SHORTCUTS.toggleSidebar}
            variant="ghost"
            tooltipPlacement="right"
            onClick={onHide}
          />
        </div>

        <div className="workspace-sidebar__scroll">
          <div className="workspace-sidebar__primary">
            <button
              type="button"
              aria-label="Starred"
              className={classNames(
                "workspace-sidebar__nav",
                starredActive && "workspace-sidebar__nav--active",
              )}
              aria-current={starredActive ? "page" : undefined}
              onClick={() => {
                onOpenStarred();
                closeIfOverlay();
              }}
            >
              <Icon icon={iconStar} />
              <span className="workspace-sidebar__label">Starred</span>
              {starredCount !== null && (
                <em className="workspace-sidebar__count" aria-hidden="true">
                  {formatCount(starredCount)}
                </em>
              )}
            </button>

            <button
              type="button"
              className="workspace-sidebar__nav"
              disabled={projectsDisabled}
              onClick={() => {
                onOpenVideoEditor();
                closeIfOverlay();
              }}
            >
              <Icon icon={iconClapperboard} />
              <span className="workspace-sidebar__label">Video editor</span>
            </button>

            <button
              type="button"
              className="workspace-sidebar__nav"
              disabled={projectsDisabled}
              onClick={() => {
                onNewStudioProject();
                closeIfOverlay();
              }}
            >
              <Icon icon={iconBookImage} />
              <span className="workspace-sidebar__label">Studio</span>
            </button>
          </div>

          <section className="workspace-sidebar__section" aria-label="Favorite folders">
            <h2>Favorites</h2>
            <div className="workspace-sidebar__folders">
              {favorites.map((entry, index) =>
                folderRow(
                  entry.path,
                  folderButton(entry.path, entry.name, favoriteDragProps(index)),
                  [
                    rowAction(
                      `Unfavorite ${entry.name}`,
                      iconHeart,
                      () => setFavorite(entry.path, true),
                      true,
                    ),
                  ],
                ),
              )}
              {favorites.length === 0 && (
                <p className="workspace-sidebar__empty">No favorite folders yet.</p>
              )}
            </div>
          </section>

          <section className="workspace-sidebar__section" aria-label="Recent folders">
            <h2>Recent</h2>
            <div className="workspace-sidebar__folders">
              {recent.map((path) => {
                const name = folderLeafName(path);
                const actions = [
                  rowAction(`Favorite ${name}`, iconHeart, () => setFavorite(path, false)),
                ];
                // The open folder heads the list whether stored or not, so it cannot be removed.
                if (!folderPathsEqual(path, currentFolder ?? "")) {
                  actions.push(
                    rowAction(`Remove ${name} from recent folders`, iconX, () => {
                      forgetRecentFolder(path);
                      setRecentRevision((revision) => revision + 1);
                    }),
                  );
                }
                return folderRow(path, folderButton(path, name), actions);
              })}
            </div>
          </section>
        </div>

        <div className="workspace-sidebar__footer">
          <button
            type="button"
            className="workspace-sidebar__nav"
            disabled={createDisabled}
            aria-keyshortcuts={ariaKeyShortcuts(SHORTCUTS.newFolder)}
            onClick={() => {
              onCreateFolder();
              closeIfOverlay();
            }}
          >
            <Icon icon={iconFolderPlus} />
            <span className="workspace-sidebar__label">New folder</span>
          </button>

          <button
            type="button"
            className="workspace-sidebar__nav"
            aria-keyshortcuts={ariaKeyShortcuts(SHORTCUTS.settings)}
            onClick={() => {
              onOpenSettings();
              closeIfOverlay();
            }}
          >
            <Icon icon={iconSettings} />
            <span className="workspace-sidebar__label">Settings</span>
            <ShortcutKeys shortcut={SHORTCUTS.settings} className="workspace-sidebar__shortcut" />
          </button>
        </div>
      </aside>
    </>
  );
}
