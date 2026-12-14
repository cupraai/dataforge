import type { ComponentProps, ReactNode } from "react";
import { BreadcrumbBar } from "@/features/folder/components/BreadcrumbBar";
import { Toolbar } from "@/features/gallery/components/Toolbar";
import { iconStar } from "@/shared/icons";
import type { FolderResponse } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";

type AppHeaderProps = {
  /** The open folder; null in the Starred gallery, which has a title in place of the path. */
  folder: FolderResponse | null;
  folderNotFound?: boolean;
  refreshing?: boolean;
  onNavigate: (path?: string) => void;
  toolbarProps: ComponentProps<typeof Toolbar>;
  activity?: ReactNode;
};

export function AppHeader({
  folder,
  folderNotFound,
  refreshing = false,
  onNavigate,
  toolbarProps,
  activity,
}: AppHeaderProps) {
  return (
    <header className="app-nav">
      <div className="app-nav__inner">
        {folder ? (
          <BreadcrumbBar
            breadcrumbs={folder.breadcrumbs}
            currentFolder={folder.path}
            hasSubfolders={folder.subfolder_count > 0}
            folderNotFound={folderNotFound}
            onNavigate={onNavigate}
          />
        ) : (
          <div className="breadcrumbs">
            <span className="breadcrumbs__current breadcrumbs__view" aria-current="page">
              <Icon icon={iconStar} />
              Starred
            </span>
          </div>
        )}
        <Toolbar {...toolbarProps} />
        {activity}
      </div>
      {refreshing && (
        <div
          className="app-nav__refresh"
          role="status"
          aria-label={folder ? "Refreshing folder" : "Refreshing starred files"}
        />
      )}
    </header>
  );
}
