import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFolder } from "@/features/folder/api/folders";
import { useHiddenFolders } from "@/features/folder/hooks/useHiddenFolders";
import {
  folderKey,
  folderLeafName,
  folderPathsEqual,
  parentFolderPath,
} from "@/features/folder/lib/folderPath";
import {
  folderChildrenQueryOptions,
  folderCountsQueryOptions,
  folderKeys,
  folderRootsQueryOptions,
} from "@/features/folder/lib/folderQuery";
import { visibleFolders } from "@/features/folder/lib/hiddenFolders";
import { formatApiError } from "@/shared/api/http";
import {
  iconChevronRight,
  iconFolder,
  iconFolderOpen,
  iconFolderPlus,
  iconHardDrive,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { FolderChild } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { TextInput } from "@/shared/ui/Field";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";

/** Counting reads each folder, and the request names them all in its address. */
const MAX_COUNTED_FOLDERS = 60;
/** Folders named in the path above the list; the ones between become one step. */
const MAX_CRUMBS = 4;

interface FolderPickerProps {
  /** Where the files are: listed, but not a place to put them. */
  currentFolder: string;
  value: string | null;
  disabled?: boolean;
  onChange: (path: string) => void;
  /** Enter on the folder already picked. */
  onSubmit: () => void;
}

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

function NewFolderRow({
  location,
  disabled,
  onCreated,
}: {
  location: string;
  disabled: boolean;
  onCreated: (path: string) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    const wanted = name?.trim();
    if (!wanted || busy) return;
    setBusy(true);
    try {
      const created = await createFolder(location, wanted);
      await queryClient.invalidateQueries({ queryKey: folderKeys.children(location) });
      setName(null);
      onCreated(created.path);
    } catch (createError) {
      setError(formatApiError(createError));
    } finally {
      setBusy(false);
    }
  };

  if (name === null) {
    return (
      <button
        type="button"
        className="folder-picker__row"
        disabled={disabled}
        onClick={() => {
          setError(null);
          setName("");
        }}
      >
        <Icon icon={iconFolderPlus} className="folder-picker__icon" />
        <span className="folder-picker__name">New folder here</span>
      </button>
    );
  }
  return (
    <div className="folder-picker__new">
      <TextInput
        ref={(input) => input?.focus()}
        size="sm"
        aria-label="Name of the new folder"
        aria-invalid={error ? true : undefined}
        placeholder="Name"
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
          // Both are the field's here, not the dialog's.
          event.preventDefault();
          event.stopPropagation();
          if (event.key === "Enter") void create();
          else setName(null);
        }}
      />
      <Button size="xs" busy={busy} disabled={!name.trim()} onClick={() => void create()}>
        Create
      </Button>
      {error && (
        <p className="field__hint field__hint--error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * One level of folders at a time, with how many files each holds. It opens beside the current
 * folder; the path above it leads up, and the arrow of a row leads down.
 */
export function FolderPicker({
  currentFolder,
  value,
  disabled = false,
  onChange,
  onSubmit,
}: FolderPickerProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef(false);
  // Null lists the drives.
  const [location, setLocation] = useState<string | null>(
    () => parentOf(currentFolder) ?? currentFolder,
  );
  const { hideHidden } = useHiddenFolders();
  const roots = useQuery({ ...folderRootsQueryOptions(), enabled: location === null });
  const children = useQuery({
    ...folderChildrenQueryOptions(location ?? ""),
    enabled: location !== null,
    retry: false,
  });

  const source = location === null ? roots : children;
  const folders = useMemo<Pick<FolderChild, "name" | "path">[]>(() => {
    if (location === null) return roots.data?.roots ?? [];
    return visibleFolders(children.data ?? [], hideHidden, currentFolder);
  }, [children.data, currentFolder, hideHidden, location, roots.data]);

  const counted = useMemo(
    () => (location === null ? [] : folders.slice(0, MAX_COUNTED_FOLDERS).map(({ path }) => path)),
    [folders, location],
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

  const go = (path: string | null) => {
    // Only a move made from inside the list may pull the focus along.
    restoreFocusRef.current = Boolean(listRef.current?.contains(document.activeElement));
    setLocation(path);
  };

  // The rows are replaced with the level, and the focus would fall out of the dialog with them.
  useEffect(() => {
    if (!restoreFocusRef.current || source.isPending) return;
    restoreFocusRef.current = false;
    listRef.current?.querySelector<HTMLElement>("[data-folder]:not(:disabled)")?.focus();
  }, [location, source.isPending]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = (event.target as Element).closest<HTMLElement>("[data-folder]");
    if (!row || event.ctrlKey || event.metaKey || event.altKey) return;
    const rows = [
      ...listRef.current!.querySelectorAll<HTMLElement>("[data-folder]:not(:disabled)"),
    ];
    const index = rows.indexOf(row);
    const path = row.dataset.folder!;
    switch (event.key) {
      case "ArrowDown":
        rows[Math.min(index + 1, rows.length - 1)].focus();
        break;
      case "ArrowUp":
        rows[Math.max(index - 1, 0)].focus();
        break;
      case "Home":
        rows[0].focus();
        break;
      case "End":
        rows[rows.length - 1].focus();
        break;
      case "ArrowRight":
        if (location === null || !folderPathsEqual(path, location)) go(path);
        break;
      case "ArrowLeft":
        if (location !== null) go(parentOf(location));
        break;
      case "Enter":
        if (value === null || !folderPathsEqual(path, value)) return;
        onSubmit();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const renderRow = (path: string, name: string, here = false) => {
    const current = folderPathsEqual(path, currentFolder);
    const count = countOf.get(folderKey(path));
    const picked = value !== null && folderPathsEqual(path, value);
    return (
      <div key={path} className="folder-picker__line">
        <button
          type="button"
          className={classNames("folder-picker__row", picked && "folder-picker__row--picked")}
          data-folder={path}
          aria-pressed={picked}
          disabled={disabled || current}
          onClick={() => onChange(path)}
          onDoubleClick={here ? undefined : () => go(path)}
        >
          <Icon icon={here ? iconFolderOpen : iconFolder} className="folder-picker__icon" />
          <span className="folder-picker__name">{name}</span>
          <span className="folder-picker__count">
            {current ? "current" : here ? "this folder" : count != null && formatCount(count)}
          </span>
        </button>
        {!here && (
          <IconButton
            icon={iconChevronRight}
            label={`Open ${name}`}
            tooltip={false}
            size="xs"
            variant="ghost"
            tabIndex={-1}
            disabled={disabled}
            onClick={() => go(path)}
          />
        )}
      </div>
    );
  };

  const trail = location === null ? [] : ancestorsOf(location);
  // A deep path keeps its ends, so it stays on one line.
  const hidden = trail.length > MAX_CRUMBS ? trail.splice(1, trail.length - MAX_CRUMBS) : [];

  return (
    <div className="folder-picker" role="group" aria-label="Destination">
      <div className="folder-picker__trail">
        <IconButton
          icon={iconHardDrive}
          label="All drives"
          size="2xs"
          variant="ghost"
          disabled={disabled || location === null}
          onClick={() => go(null)}
        />
        {trail.map((path, index) => (
          <Fragment key={path}>
            <button
              type="button"
              className="folder-picker__crumb"
              disabled={disabled || path === location}
              onClick={() => go(path)}
            >
              {folderLeafName(path) || path}
            </button>
            {index === 0 && hidden.length > 0 && (
              <button
                type="button"
                className="folder-picker__crumb"
                aria-label={`Open ${folderLeafName(hidden[hidden.length - 1])}`}
                disabled={disabled}
                onClick={() => go(hidden[hidden.length - 1])}
              >
                …
              </button>
            )}
          </Fragment>
        ))}
      </div>

      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- arrows step the rows */}
      <div
        ref={listRef}
        className="folder-picker__list"
        data-scroll-lock-allow
        onKeyDown={handleKeyDown}
      >
        {location !== null && renderRow(location, folderLeafName(location) || location, true)}
        {folders.map((folder) => renderRow(folder.path, folder.name || folder.path))}
        {source.isError && (
          <p className="folder-picker__note" role="alert">
            {formatApiError(source.error)}
          </p>
        )}
        {location !== null && !source.isError && (
          <NewFolderRow
            key={`new in ${location}`}
            location={location}
            disabled={disabled}
            onCreated={onChange}
          />
        )}
      </div>
    </div>
  );
}
