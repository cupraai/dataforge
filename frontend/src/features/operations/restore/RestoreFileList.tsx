import { useEffect, useRef, useState, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { thumbnailUrl } from "@/entities/asset/api/media";
import { iconCheck, iconFileImage, iconVideo } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { CaptionBackupCompareEntry } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Icon } from "@/shared/ui/Icon";
import { MiddleTruncate } from "@/shared/ui/MiddleTruncate";
import { SearchInput } from "@/shared/ui/SearchInput";

export type RestoreKindFilter = "all" | "changed" | "missing" | "unreadable";

const ROW_HEIGHT = 54;
const ROW_GAP = 2;

interface RestoreFileListProps {
  items: readonly CaptionBackupCompareEntry[];
  totalMatchingQuery: number;
  kindCounts: { changed: number; missing: number; unreadable: number };
  kindFilter: RestoreKindFilter;
  onKindFilterChange: (next: RestoreKindFilter) => void;
  query: string;
  onQueryChange: (next: string) => void;
  searchRef?: RefObject<HTMLInputElement | null>;
  activePath: string | null;
  onSelectActive: (path: string) => void;
  selectedPaths: ReadonlySet<string>;
  restoredPaths: ReadonlySet<string>;
  onToggleSelected: (path: string) => void;
  onToggleAllVisible: () => void;
  onClearSelection: () => void;
  disabled?: boolean;
  searching?: boolean;
}

function RowThumb({ entry }: { entry: CaptionBackupCompareEntry }) {
  const [failed, setFailed] = useState(false);
  const isVideo = entry.media_type === "video";
  const src = thumbnailUrl(entry.path, 160, entry.version ?? undefined);

  return (
    <span className="restore-file-list__thumb" aria-hidden="true">
      {failed ? (
        <Icon
          icon={isVideo ? iconVideo : iconFileImage}
          className="restore-file-list__thumb-icon"
        />
      ) : (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />
      )}
      {isVideo && !failed && (
        <span className="restore-file-list__video-mark">
          <Icon icon={iconVideo} />
        </span>
      )}
    </span>
  );
}

/** Virtualized left rail for browsing, filtering, and multi-selecting differing captions. */
export function RestoreFileList({
  items,
  totalMatchingQuery,
  kindCounts,
  kindFilter,
  onKindFilterChange,
  query,
  onQueryChange,
  searchRef,
  activePath,
  onSelectActive,
  selectedPaths,
  restoredPaths,
  onToggleSelected,
  onToggleAllVisible,
  onClearSelection,
  disabled = false,
  searching = false,
}: RestoreFileListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const visibleSelectable = items.filter(
    (entry) => entry.can_restore && !restoredPaths.has(entry.path),
  );
  const visibleSelectedCount = visibleSelectable.filter((entry) =>
    selectedPaths.has(entry.path),
  ).length;
  const allVisibleSelected =
    visibleSelectable.length > 0 && visibleSelectedCount === visibleSelectable.length;
  const someVisibleSelected = visibleSelectedCount > 0 && !allVisibleSelected;

  // Flags TanStack Virtual for the React Compiler, which this app does not use.
  // oxlint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    gap: ROW_GAP,
    overscan: 8,
    getItemKey: (index) => items[index]?.path ?? index,
  });

  const activeIndex = activePath ? items.findIndex((item) => item.path === activePath) : -1;
  const { scrollToIndex } = virtualizer;
  useEffect(() => {
    if (activeIndex >= 0) scrollToIndex?.(activeIndex, { align: "auto" });
  }, [activeIndex, scrollToIndex]);

  const chips = (
    [
      ["all", "All", totalMatchingQuery],
      ["changed", "Changed", kindCounts.changed],
      ["missing", "New", kindCounts.missing],
      ["unreadable", "Unreadable", kindCounts.unreadable],
    ] as const
  ).filter(([key, , count]) => key === "all" || count > 0);

  return (
    <aside className="restore-file-list" aria-label="Changed captions">
      <div className="restore-file-list__controls">
        <SearchInput
          ref={searchRef}
          label="Filter by file or caption"
          placeholder="Filter by file or caption"
          value={query}
          onChange={onQueryChange}
        />

        {chips.length > 1 && (
          <div className="restore-file-list__kinds" role="radiogroup" aria-label="Filter by status">
            {chips.map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={kindFilter === key}
                className={classNames(
                  "restore-file-list__chip",
                  kindFilter === key && "restore-file-list__chip--active",
                )}
                onClick={() => onKindFilterChange(key)}
              >
                {label} <span>{formatCount(count)}</span>
              </button>
            ))}
          </div>
        )}

        <div className="restore-file-list__select-bar">
          <Checkbox
            className="restore-file-list__select-all"
            label={
              selectedPaths.size > 0
                ? `${formatCount(selectedPaths.size)} selected`
                : `Select all (${formatCount(visibleSelectable.length)})`
            }
            checked={allVisibleSelected}
            indeterminate={someVisibleSelected}
            disabled={disabled || visibleSelectable.length === 0}
            onChange={onToggleAllVisible}
          />
          {selectedPaths.size > 0 && (
            <Button size="xs" variant="text" disabled={disabled} onClick={onClearSelection}>
              Clear
            </Button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        className={classNames(
          "restore-file-list__scroll",
          searching && "restore-file-list__scroll--searching",
        )}
      >
        {items.length === 0 ? (
          <p className="restore-file-list__empty">
            {query.trim() || kindFilter !== "all"
              ? "No matching captions."
              : "No differing captions."}
          </p>
        ) : (
          <div
            className="restore-file-list__canvas"
            style={{ height: `${virtualizer.getTotalSize()}px` }}
          >
            {virtualizer.getVirtualItems().map((row) => {
              const entry = items[row.index];
              if (!entry) return null;
              const isActive = entry.path === activePath;
              const isRestored = restoredPaths.has(entry.path);
              const canSelect = entry.can_restore && !isRestored;
              const isChecked = canSelect && selectedPaths.has(entry.path);

              return (
                <div
                  key={row.key}
                  data-index={row.index}
                  className={classNames(
                    "restore-file-list__row",
                    isActive && "restore-file-list__row--active",
                    isRestored && "restore-file-list__row--restored",
                  )}
                  style={{
                    height: `${ROW_HEIGHT}px`,
                    transform: `translateY(${row.start}px)`,
                  }}
                >
                  <Checkbox
                    className="restore-file-list__check"
                    label={
                      <span className="restore-file-list__check-label">Select {entry.name}</span>
                    }
                    checked={isChecked}
                    disabled={disabled || !canSelect}
                    onChange={() => onToggleSelected(entry.path)}
                  />
                  <button
                    type="button"
                    className="restore-file-list__item"
                    aria-current={isActive ? "true" : undefined}
                    onClick={() => onSelectActive(entry.path)}
                  >
                    <RowThumb key={`${entry.path}:${entry.version ?? ""}`} entry={entry} />
                    <span className="restore-file-list__meta">
                      <MiddleTruncate text={entry.name} className="restore-file-list__name" />
                      {isRestored ? (
                        <span className="restore-file-list__status restore-file-list__status--restored">
                          <Icon icon={iconCheck} className="restore-file-list__status-icon" />
                          Restored
                        </span>
                      ) : entry.kind === "missing" ? (
                        <span className="restore-file-list__status restore-file-list__status--new">
                          New caption
                        </span>
                      ) : entry.kind === "unreadable" ? (
                        <span className="restore-file-list__status restore-file-list__status--unreadable">
                          Unreadable
                        </span>
                      ) : (
                        <span className="restore-file-list__status">Changed</span>
                      )}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
