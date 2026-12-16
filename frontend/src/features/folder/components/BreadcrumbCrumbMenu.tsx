import { useQuery } from "@tanstack/react-query";
import { useFolderPrefetch } from "@/features/folder/hooks/useFolderPrefetch";
import { useOpenFolderInNewTab } from "@/features/folder/hooks/useOpenFolderInNewTab";
import { useHiddenFolders } from "@/features/folder/hooks/useHiddenFolders";
import { visibleFolders } from "@/features/folder/lib/hiddenFolders";
import { folderPathsEqual } from "@/features/folder/lib/folderPath";
import { folderChildrenQueryOptions } from "@/features/folder/lib/folderQuery";
import { formatApiError } from "@/shared/api/http";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconChevronRight, iconFolder } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Menu, MenuItem } from "@/shared/ui/Menu";
import { Icon } from "@/shared/ui/Icon";

interface BreadcrumbCrumbMenuProps {
  /** Folder whose immediate children this menu lists. */
  folderPath: string;
  /** Crumb name, for the accessible label. */
  label: string;
  /** The next crumb along — the child the user is currently inside, if any. */
  activeChildPath?: string;
  onNavigate: (path: string) => void;
}

export function BreadcrumbCrumbMenu({
  folderPath,
  label,
  activeChildPath,
  onNavigate,
}: BreadcrumbCrumbMenuProps) {
  const menu = usePopupMenu();
  const { open, close, rootRef, triggerProps } = menu;
  const prefetch = useFolderPrefetch();
  const openInNewTab = useOpenFolderInNewTab();

  // Re-read on every open: folders come and go, and a cached list shows while it loads.
  const childrenQuery = useQuery({ ...folderChildrenQueryOptions(folderPath), enabled: open });
  const { hideHidden } = useHiddenFolders();
  const listed = childrenQuery.data;
  const children = listed ? visibleFolders(listed, hideHidden, activeChildPath) : null;
  const error = childrenQuery.isError ? formatApiError(childrenQuery.error) : null;
  const loading = childrenQuery.isFetching;

  const handleSelect = (path: string) => {
    close();
    onNavigate(path);
  };

  const status = error ?? (children === null && loading ? "Loading..." : null);
  const showEmpty = !status && children !== null && children.length === 0;

  return (
    <div ref={rootRef} className="breadcrumbs__menu">
      <button
        type="button"
        className="breadcrumbs__sep-btn"
        aria-label={`Subfolders of ${label}`}
        {...triggerProps}
      >
        <Icon
          icon={iconChevronRight}
          className={classNames("breadcrumbs__sep", open && "breadcrumbs__sep--open")}
        />
      </button>

      <Menu
        menu={menu}
        label={`Subfolders of ${label}`}
        placement="bottom-start"
        className="breadcrumbs__menu-panel"
      >
        {status && <p className="breadcrumbs__menu-status">{status}</p>}
        {showEmpty && <p className="breadcrumbs__menu-status">No subfolders</p>}

        {children?.map((child) => {
          const isActive = activeChildPath ? folderPathsEqual(child.path, activeChildPath) : false;
          return (
            <MenuItem
              key={child.path}
              icon={iconFolder}
              label={child.name}
              current={isActive}
              onSelect={() => handleSelect(child.path)}
              {...prefetch(child.path)}
              {...openInNewTab(child.path)}
            />
          );
        })}
      </Menu>
    </div>
  );
}
