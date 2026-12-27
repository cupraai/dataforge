import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { iconFolder, iconSearch, iconZap } from "@/shared/icons";
import { folderLeafName, parseDirectFolderPath } from "@/shared/lib/folderPath";
import { classNames } from "@/shared/lib/classNames";
import { ariaKeyShortcuts, SHORTCUTS } from "@/shared/lib/shortcuts";
import { Icon } from "@/shared/ui/Icon";
import { DialogShell } from "@/shared/ui/DialogShell";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";
import { touchRecentAction } from "@/entities/preferences/quickActionHistory";
import { browseGroups, rankQuickActionItems } from "./quickActionResults";
import type { QuickActionGroup, QuickActionItem } from "./types";

interface QuickActionDialogProps {
  items: QuickActionItem[];
  recentItems: QuickActionItem[];
  onClose: () => void;
  /** Set while a gallery is on screen; the last row hands the query to its search. */
  onSearchGallery?: (query: string) => void;
  /** Navigates directly when the user types or pastes an absolute folder path. */
  onNavigateFolder?: (path: string) => void;
}

// Made per query, so it never resolves from the recent list.
const SEARCH_FALLBACK_ID = "search:gallery";
const DIRECT_PATH_ID = "navigate:direct-path";

export function QuickActionDialog({
  items,
  recentItems,
  onClose,
  onSearchGallery,
  onNavigateFolder,
}: QuickActionDialogProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRowRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");

  const trimmed = query.trim();
  const groups = useMemo<QuickActionGroup[]>(() => {
    if (!trimmed) return browseGroups(recentItems, items);

    const results = rankQuickActionItems(items, trimmed);
    const directPath = onNavigateFolder ? parseDirectFolderPath(trimmed) : null;
    if (directPath && onNavigateFolder) {
      results.unshift({
        id: DIRECT_PATH_ID,
        section: "goTo",
        label: `Open folder: ${folderLeafName(directPath)}`,
        end: directPath,
        icon: iconFolder,
        run: () => onNavigateFolder(directPath),
      });
    } else if (onSearchGallery) {
      results.push({
        id: SEARCH_FALLBACK_ID,
        section: "app",
        label: `Search files for "${trimmed}"`,
        icon: iconSearch,
        run: () => onSearchGallery(trimmed),
      });
    }
    return results.length > 0 ? [{ id: "results", label: "Results", items: results }] : [];
  }, [items, onNavigateFolder, onSearchGallery, recentItems, trimmed]);

  const rows = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  // Where each group's items start in `rows`, so a row's option id matches its flat index.
  const groupOffsets = useMemo(
    () =>
      groups.map((_, index) =>
        groups.slice(0, index).reduce((sum, group) => sum + group.items.length, 0),
      ),
    [groups],
  );
  const selectable = useMemo(() => rows.filter((item) => !item.disabled), [rows]);

  // Track by id so a jobs refresh cannot leave the highlight on whichever row slid into its slot.
  const [activeId, setActiveId] = useState<string | null>(null);

  const [lastQuery, setLastQuery] = useState(query);
  if (lastQuery !== query) {
    setLastQuery(query);
    setActiveId(null);
  }

  const activeIndex = selectable.findIndex((item) => item.id === activeId);
  const active = activeIndex >= 0 ? selectable[activeIndex] : (selectable[0] ?? null);

  const activeRowIndex = active ? rows.indexOf(active) : -1;
  const activeDomId = activeRowIndex >= 0 ? `${listId}-option-${activeRowIndex}` : undefined;

  useEffect(() => {
    activeRowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [activeDomId]);

  const move = (delta: number) => {
    if (selectable.length === 0) return;

    const base = activeIndex >= 0 ? activeIndex : 0;
    const next = (base + delta + selectable.length) % selectable.length;
    setActiveId(selectable[next].id);
  };

  // Ignore mousemove with unchanged coordinates; arrowing scrolls the list under a stationary cursor.
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  const handleRowPointerMove = (event: MouseEvent<HTMLDivElement>, item: QuickActionItem) => {
    const last = pointerRef.current;
    if (last && last.x === event.clientX && last.y === event.clientY) return;

    pointerRef.current = { x: event.clientX, y: event.clientY };
    if (!item.disabled) setActiveId(item.id);
  };

  const runItem = (item: QuickActionItem) => {
    if (item.disabled) return;

    if (item.id !== SEARCH_FALLBACK_ID && item.id !== DIRECT_PATH_ID) {
      touchRecentAction(item.repeats ?? item.id);
    }
    onClose();
    item.run();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(-1);
        break;
      case "Home":
        if (selectable.length > 0) {
          event.preventDefault();
          setActiveId(selectable[0].id);
        }
        break;
      case "End":
        if (selectable.length > 0) {
          event.preventDefault();
          setActiveId(selectable[selectable.length - 1].id);
        }
        break;
      case "Enter":
        if (active) {
          event.preventDefault();
          runItem(active);
        }
        break;
      default:
        break;
    }
  };

  return (
    <DialogShell
      block="quick-action"
      label="Quick actions"
      onClose={onClose}
      scrollLock="quick-action-open"
      backdropLabel="Close quick actions"
      initialFocusRef={inputRef}
    >
      <div className="quick-action__search">
        <Icon icon={iconZap} className="quick-action__search-icon" />
        <input
          ref={inputRef}
          type="text"
          className="quick-action__input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Run a job, go to a folder, change the view..."
          aria-label="Search jobs, actions, and folders"
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={activeDomId}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
        />
      </div>

      <div
        id={listId}
        className="quick-action__results"
        role="listbox"
        aria-label="Quick action results"
      >
        {groups.map((group, groupIndex) => (
          <div key={group.id} className="quick-action__group" role="group" aria-label={group.label}>
            {!trimmed && (
              <div className="quick-action__group-label" aria-hidden="true">
                {group.label}
              </div>
            )}

            {group.items.map((item, itemIndex) => {
              const rowIndex = groupOffsets[groupIndex] + itemIndex;
              const isActive = item === active;

              return (
                /* oxlint-disable-next-line
                   jsx-a11y/click-events-have-key-events,
                   jsx-a11y/interactive-supports-focus
                   -- activedescendant option; the input keeps focus */
                <div
                  key={item.id}
                  ref={isActive ? activeRowRef : undefined}
                  id={`${listId}-option-${rowIndex}`}
                  role="option"
                  aria-selected={isActive}
                  aria-disabled={item.disabled || undefined}
                  aria-keyshortcuts={
                    item.shortcut ? ariaKeyShortcuts(SHORTCUTS[item.shortcut]) : undefined
                  }
                  className={classNames(
                    "quick-action__option",
                    item.disabled && "quick-action__option--disabled",
                  )}
                  onMouseMove={(event) => handleRowPointerMove(event, item)}
                  onClick={() => runItem(item)}
                >
                  <Icon icon={item.icon} className="quick-action__option-icon" />
                  <span className="quick-action__option-label">{item.label}</span>
                  {item.end && <span className="quick-action__option-end">{item.end}</span>}
                  {item.shortcut && (
                    <ShortcutKeys
                      shortcut={SHORTCUTS[item.shortcut]}
                      className="quick-action__option-keys"
                    />
                  )}
                </div>
              );
            })}
          </div>
        ))}

        {rows.length === 0 && (
          <p className="quick-action__empty" role="status">
            No matches
          </p>
        )}
      </div>
    </DialogShell>
  );
}
