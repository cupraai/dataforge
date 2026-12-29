import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFolder } from "@/entities/folder/api/folders";
import { driveIcon, listDrives } from "@/entities/folder/drives";
import { readRecentFolderPaths } from "@/entities/folder/folderPreferences";
import {
  folderChildrenQueryOptions,
  folderCountsQueryOptions,
  folderKeys,
  folderRootsQueryOptions,
} from "@/entities/folder/folderQuery";
import { visibleFolders } from "@/entities/folder/hiddenFolders";
import { useFolderFavorites } from "@/entities/folder/useFolderFavorites";
import { useHiddenFolders } from "@/entities/folder/useHiddenFolders";
import { formatApiError } from "@/shared/api/http";
import {
  iconAlertTriangle,
  iconArrowUp,
  iconChevronRight,
  iconFolder,
  iconFolderOpen,
  iconFolderPlus,
  iconHeart,
  iconHistory,
  iconHome,
  iconX,
  type AppIcon,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import {
  folderKey,
  folderLeafName,
  folderPathsEqual,
  parentFolderPath,
} from "@/shared/lib/folderPath";
import { formatCount } from "@/shared/lib/format";
import type { FolderFavorite } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { TextInput } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Tooltip } from "@/shared/ui/Tooltip";

/** Counting reads each folder, and the request names them all in its address. */
const MAX_COUNTED_FOLDERS = 60;
/** Folders named in the path above the list; the ones between become one step. */
const MAX_CRUMBS = 3;
/** Caps recent places so drives remain visible without scrolling. */
const MAX_RECENT_PLACES = 5;
const NO_FAVORITES: readonly FolderFavorite[] = [];

interface FolderPickerProps {
  /** Where the files currently live; browsable, but not a valid destination itself. */
  currentFolder: string;
  /** The folder currently open in the browser. */
  location: string;
  /** Number of files being moved or copied, used to phrase the origin tag. */
  fileCount: number;
  disabled?: boolean;
  onLocationChange: (path: string) => void;
  onErrorChange?: (hasError: boolean) => void;
}

type PendingFocus = { kind: "first" } | { kind: "path"; path: string };

/** The folder above, or null above a drive or a network share. */
function parentOf(path: string): string | null {
  if (/^\\\\[^\\]+\\[^\\]+$/.test(path)) return null;
  const parent = parentFolderPath(path);
  return !parent || folderPathsEqual(parent, path) ? null : parent;
}

/** From the drive down to `path`, itself included. */
function ancestorsOf(path: string): string[] {
  const chain = [path];
  for (let parent = parentOf(path); parent !== null; parent = parentOf(parent)) {
    chain.unshift(parent);
  }
  return chain;
}

function PlaceButton({
  icon,
  label,
  extra,
  tooltip,
  active,
  disabled,
  ariaLabel,
  onClick,
}: {
  icon: AppIcon;
  label: string;
  extra?: ReactNode;
  tooltip?: string;
  active: boolean;
  disabled: boolean;
  ariaLabel?: string;
  onClick: () => void;
}) {
  return (
    <Tooltip content={tooltip} placement="right">
      <button
        type="button"
        className={classNames("folder-picker__place", active && "folder-picker__place--active")}
        aria-label={ariaLabel}
        aria-current={active ? "location" : undefined}
        disabled={disabled}
        onClick={onClick}
      >
        <Icon icon={icon} className="folder-picker__icon" />
        <span className="folder-picker__name">
          {label}
          {extra}
        </span>
      </button>
    </Tooltip>
  );
}

function NewFolderBar({
  location,
  locationName,
  disabled,
  onCreated,
}: {
  location: string;
  locationName: string;
  disabled: boolean;
  onCreated: (path: string) => void;
}) {
  const queryClient = useQueryClient();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = name !== null;

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const cancel = () => {
    setName(null);
    setError(null);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const create = async () => {
    const wanted = name?.trim();
    if (!wanted || busy) return;
    setBusy(true);
    try {
      const created = await createFolder(location, wanted);
      await queryClient.invalidateQueries({ queryKey: folderKeys.children(location) });
      setName(null);
      setError(null);
      onCreated(created.path);
    } catch (createError) {
      setError(formatApiError(createError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="folder-picker__footer">
      {name === null ? (
        <button
          ref={triggerRef}
          type="button"
          className="folder-picker__new-trigger"
          disabled={disabled}
          onClick={() => {
            setError(null);
            setName("");
          }}
        >
          <Icon icon={iconFolderPlus} className="folder-picker__icon" />
          <span className="folder-picker__name">New folder in {locationName}</span>
        </button>
      ) : (
        <div className="folder-picker__new">
          <TextInput
            ref={inputRef}
            size="sm"
            aria-label="Name of the new folder"
            aria-invalid={error ? true : undefined}
            placeholder="New folder name"
            value={name}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== "Escape") return;
              // Both keys belong to this inline field, not the enclosing dialog.
              event.preventDefault();
              event.stopPropagation();
              if (event.key === "Enter") void create();
              else cancel();
            }}
          />
          <Button size="xs" busy={busy} disabled={!name.trim()} onClick={() => void create()}>
            Create
          </Button>
          <IconButton
            icon={iconX}
            label="Cancel new folder"
            tooltip={false}
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={cancel}
          />
          {error && (
            <p className="field__hint field__hint--error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Folder browser for picking a destination: click any folder to open it, jump via Places or the
 * path bar, and confirm once inside the desired folder.
 */
export function FolderPicker({
  currentFolder,
  location,
  fileCount,
  disabled = false,
  onLocationChange,
  onErrorChange,
}: FolderPickerProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const pendingFocusRef = useRef<PendingFocus | null>(null);
  const { hideHidden } = useHiddenFolders();

  const favorites = useFolderFavorites().data ?? NO_FAVORITES;
  const rootsQuery = useQuery(folderRootsQueryOptions());
  const children = useQuery({
    ...folderChildrenQueryOptions(location),
    retry: false,
  });

  useEffect(() => {
    onErrorChange?.(children.isError);
  }, [children.isError, onErrorChange]);

  const roots = useMemo(() => rootsQuery.data?.roots ?? [], [rootsQuery.data]);
  const homeRoot = useMemo(() => roots.find((root) => root.kind === "home") ?? null, [roots]);
  const drives = useMemo(() => listDrives(roots), [roots]);

  const recent = useMemo(() => {
    const favoritePaths = favorites.map((entry) => entry.path);
    return readRecentFolderPaths()
      .filter(
        (path) =>
          !folderPathsEqual(path, currentFolder) &&
          !favoritePaths.some((fav) => folderPathsEqual(fav, path)),
      )
      .slice(0, MAX_RECENT_PLACES);
  }, [currentFolder, favorites]);

  const folders = useMemo(
    () => visibleFolders(children.data ?? [], hideHidden, currentFolder),
    [children.data, currentFolder, hideHidden],
  );

  const counted = useMemo(
    () =>
      children.isError
        ? []
        : [location, ...folders.map(({ path }) => path)].slice(0, MAX_COUNTED_FOLDERS),
    [children.isError, folders, location],
  );
  // Read on every opening: the last copy or move may have changed them.
  const counts = useQuery({
    ...folderCountsQueryOptions(counted),
    enabled: counted.length > 0,
    refetchOnMount: "always",
  });
  const countOf = useMemo(
    () => new Map(counts.data?.map((entry) => [folderKey(entry.path), entry.file_count])),
    [counts.data],
  );

  const go = (nextPath: string, options?: { focusList?: boolean; returnTo?: string }) => {
    if (folderPathsEqual(nextPath, location)) return;
    const fromList = Boolean(listRef.current?.contains(document.activeElement));
    if (options?.focusList || fromList) {
      pendingFocusRef.current = options?.returnTo
        ? { kind: "path", path: options.returnTo }
        : { kind: "first" };
    }
    onLocationChange(nextPath);
  };

  // Keep focus inside the list across folder transitions instead of dropping it to the body.
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending || children.isPending) return;
    pendingFocusRef.current = null;
    const list = listRef.current;
    if (!list) return;
    const rows = [...list.querySelectorAll<HTMLElement>("[data-folder]:not(:disabled)")];
    const target =
      (pending.kind === "path"
        ? rows.find((row) => folderPathsEqual(row.dataset.folder ?? "", pending.path))
        : undefined) ?? rows[0];
    (target ?? list).focus();
  }, [location, children.isPending]);

  const parent = parentOf(location);
  const locationName = folderLeafName(location) || location;
  const isCurrent = folderPathsEqual(location, currentFolder);
  const locationCount = countOf.get(folderKey(location));

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "ArrowLeft" || event.key === "Backspace") {
      if (parent !== null) {
        event.preventDefault();
        go(parent, { focusList: true, returnTo: location });
      }
      return;
    }

    const row = (event.target as Element).closest<HTMLElement>("[data-folder]");
    if (!row || !listRef.current) return;
    const rows = [...listRef.current.querySelectorAll<HTMLElement>("[data-folder]:not(:disabled)")];
    const index = rows.indexOf(row);
    const path = row.dataset.folder!;
    switch (event.key) {
      case "ArrowDown":
        rows[Math.min(index + 1, rows.length - 1)]?.focus();
        break;
      case "ArrowUp":
        rows[Math.max(index - 1, 0)]?.focus();
        break;
      case "Home":
        rows[0]?.focus();
        break;
      case "End":
        rows[rows.length - 1]?.focus();
        break;
      case "ArrowRight":
        go(path, { focusList: true });
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const trail = ancestorsOf(location);
  // A deep path keeps its ends, so it stays on one line.
  const hidden = trail.length > MAX_CRUMBS ? trail.splice(1, trail.length - MAX_CRUMBS) : [];

  return (
    <div className="folder-picker" role="group" aria-label="Destination">
      <nav className="folder-picker__places" aria-label="Places" data-scroll-lock-allow>
        {favorites.length > 0 && (
          <div className="folder-picker__section">
            <h3 className="folder-picker__section-title">Favorites</h3>
            {favorites.map((entry) => (
              <PlaceButton
                key={entry.path}
                icon={iconHeart}
                label={entry.name}
                tooltip={entry.path}
                active={folderPathsEqual(entry.path, location)}
                disabled={disabled}
                onClick={() => go(entry.path)}
              />
            ))}
          </div>
        )}

        {recent.length > 0 && (
          <div className="folder-picker__section">
            <h3 className="folder-picker__section-title">Recent</h3>
            {recent.map((path) => (
              <PlaceButton
                key={path}
                icon={iconHistory}
                label={folderLeafName(path) || path}
                tooltip={path}
                active={folderPathsEqual(path, location)}
                disabled={disabled}
                onClick={() => go(path)}
              />
            ))}
          </div>
        )}

        {(homeRoot !== null || drives.length > 0) && (
          <div className="folder-picker__section">
            <h3 className="folder-picker__section-title">Locations</h3>
            {homeRoot && (
              <PlaceButton
                icon={iconHome}
                label={homeRoot.name}
                tooltip={homeRoot.path}
                active={folderPathsEqual(homeRoot.path, location)}
                disabled={disabled}
                onClick={() => go(homeRoot.path)}
              />
            )}
            {drives.map((drive) => {
              const driveName = drive.label ? `${drive.name} ${drive.label}` : drive.name;
              const mount = drive.path.startsWith("/") ? drive.path : undefined;
              return (
                <PlaceButton
                  key={drive.path}
                  icon={driveIcon(drive.kind)}
                  label={drive.name}
                  extra={
                    drive.label && (
                      <span className="folder-picker__drive-label"> {drive.label}</span>
                    )
                  }
                  tooltip={mount}
                  ariaLabel={driveName}
                  active={folderPathsEqual(drive.path, location)}
                  disabled={disabled}
                  onClick={() => go(drive.path)}
                />
              );
            })}
          </div>
        )}
      </nav>

      <div className="folder-picker__browser">
        <div className="folder-picker__bar">
          <IconButton
            icon={iconArrowUp}
            label={parent ? `Up to ${folderLeafName(parent) || parent}` : "Parent folder"}
            size="xs"
            variant="ghost"
            disabled={disabled || parent === null}
            onClick={() => {
              if (parent === null) return;
              go(parent, { focusList: parentOf(parent) === null, returnTo: location });
            }}
          />
          <nav className="folder-picker__trail" aria-label="Folder path">
            {trail.map((path, index) => {
              const name = folderLeafName(path) || path;
              const isLeaf = index === trail.length - 1;
              return (
                <Fragment key={path}>
                  {index > 0 && (
                    <Icon
                      icon={iconChevronRight}
                      className="folder-picker__sep"
                      aria-hidden="true"
                    />
                  )}
                  {isLeaf ? (
                    <span
                      className="folder-picker__crumb folder-picker__crumb--current"
                      aria-current="location"
                      title={path}
                    >
                      {name}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={classNames(
                        "folder-picker__crumb",
                        index === 0 && "folder-picker__crumb--root",
                      )}
                      disabled={disabled}
                      title={path}
                      onClick={() => go(path, { focusList: true })}
                    >
                      {name}
                    </button>
                  )}
                  {index === 0 && hidden.length > 0 && (
                    <>
                      <Icon
                        icon={iconChevronRight}
                        className="folder-picker__sep"
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        className="folder-picker__crumb folder-picker__crumb--ellipsis"
                        aria-label={`Open ${folderLeafName(hidden[hidden.length - 1])}`}
                        title={hidden[hidden.length - 1]}
                        disabled={disabled}
                        onClick={() => go(hidden[hidden.length - 1], { focusList: true })}
                      >
                        …
                      </button>
                    </>
                  )}
                </Fragment>
              );
            })}
          </nav>
        </div>

        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- arrow nav */}
        <div
          ref={listRef}
          className="folder-picker__list"
          role="region"
          aria-label="Folders"
          tabIndex={-1}
          data-scroll-lock-allow
          onKeyDown={handleKeyDown}
        >
          {children.isPending && <p className="folder-picker__note">Loading...</p>}

          {!children.isPending && children.isError && (
            <div className="folder-picker__empty">
              <Icon
                icon={iconAlertTriangle}
                className="folder-picker__empty-icon folder-picker__empty-icon--error"
                aria-hidden="true"
              />
              <p className="folder-picker__empty-title" role="alert">
                {formatApiError(children.error)}
              </p>
              {parent !== null && (
                <Button
                  size="xs"
                  disabled={disabled}
                  onClick={() => go(parent, { focusList: true, returnTo: location })}
                >
                  Go up to {folderLeafName(parent) || parent}
                </Button>
              )}
            </div>
          )}

          {!children.isPending && !children.isError && folders.length === 0 && (
            <div className="folder-picker__empty">
              <Icon
                icon={iconFolderOpen}
                className="folder-picker__empty-icon"
                aria-hidden="true"
              />
              <p className="folder-picker__empty-title">No subfolders</p>
              {isCurrent ? (
                <p className="folder-picker__empty-hint">
                  {parent
                    ? `Go up to ${folderLeafName(parent) || parent}, pick a place, or create a subfolder.`
                    : "Pick a place or create a subfolder."}
                </p>
              ) : (
                locationCount != null && (
                  <p className="folder-picker__empty-hint">
                    {locationCount === 0
                      ? "Empty folder"
                      : `${formatCount(locationCount)} ${locationCount === 1 ? "file" : "files"} in ${locationName}`}
                  </p>
                )
              )}
            </div>
          )}

          {!children.isPending &&
            !children.isError &&
            folders.map((folder) => {
              const name = folder.name || folder.path;
              const isSource = folderPathsEqual(folder.path, currentFolder);
              const count = countOf.get(folderKey(folder.path));
              return (
                <button
                  key={folder.path}
                  type="button"
                  className={classNames(
                    "folder-picker__row",
                    isSource && "folder-picker__row--source",
                  )}
                  data-folder={folder.path}
                  disabled={disabled}
                  onClick={() => go(folder.path, { focusList: true })}
                >
                  <Icon icon={iconFolder} className="folder-picker__icon" />
                  <span className="folder-picker__name">{name}</span>
                  {isSource ? (
                    <span className="folder-picker__tag">
                      {fileCount === 1 ? "File is here" : "Files are here"}
                    </span>
                  ) : (
                    count != null && (
                      <span className="folder-picker__count">{formatCount(count)}</span>
                    )
                  )}
                  <Icon
                    icon={iconChevronRight}
                    className="folder-picker__chevron"
                    aria-hidden="true"
                  />
                </button>
              );
            })}
        </div>

        {!children.isError && (
          <NewFolderBar
            key={location}
            location={location}
            locationName={locationName}
            disabled={disabled}
            onCreated={(createdPath) => go(createdPath, { focusList: true })}
          />
        )}
      </div>
    </div>
  );
}
