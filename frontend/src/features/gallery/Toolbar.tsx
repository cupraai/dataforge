import { useId, useRef, type ReactNode } from "react";
import {
  PICTURE_SIZE_DEFAULT,
  PICTURE_SIZE_MAX,
  PICTURE_SIZE_MIN,
} from "@/features/gallery/hooks/usePictureSize";
import { DISPLAY_MODE_COMMANDS } from "@/features/gallery/galleryCommands";
import { resolveCommand } from "@/shared/commands/command";
import {
  searchRegexError,
  type FileFilter,
  type GalleryRange,
  type GalleryRanges,
  type GallerySize,
  type ItemFilter,
  type MediaTypeFilter,
  type RangeAxis,
  type SortOption,
} from "@/entities/folder/query";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import { iconAsterisk, iconImage, iconSearch, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import { ariaKeyShortcuts, SHORTCUTS } from "@/shared/lib/shortcuts";
import type { CardBadgeMode, GalleryDisplayMode } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { ShortcutHint } from "@/shared/ui/ShortcutKeys";
import { Tooltip } from "@/shared/ui/Tooltip";
import { ActiveFilters } from "./ActiveFilters";
import { GalleryDisplayMenu } from "./GalleryDisplayMenu";
import { ToolbarFilterMenu, type RangeControls } from "./ToolbarFilterMenu";
import { ToolbarSortMenu } from "./ToolbarSortMenu";

interface ToolbarProps {
  searchQuery: string;
  searchRegex: boolean;
  sort: SortOption;
  defaultSort?: SortOption;
  filter: ItemFilter;
  filterCounts: Record<ItemFilter, number>;
  mediaTypeFilter: MediaTypeFilter;
  mediaTypeFilterCounts: Record<MediaTypeFilter, number>;
  fileFilter: FileFilter;
  fileFilterCounts: Record<FileFilter, number>;
  sizeFilter?: GallerySize | null;
  aspectFilter?: string | null;
  extensionFilter?: string | null;
  filteredCount?: number;
  displayMode?: GalleryDisplayMode;
  onDisplayModeChange?: (value: GalleryDisplayMode) => void;
  badges?: CardBadgeMode;
  onBadgesChange?: (value: CardBadgeMode) => void;
  pictureSize?: number;
  onPictureSizeChange?: (value: number) => void;
  onSearchQueryChange: (value: string) => void;
  onSearchRegexChange: (value: boolean) => void;
  onSortChange: (value: SortOption) => void;
  onFilterChange: (value: ItemFilter) => void;
  onMediaTypeFilterChange: (value: MediaTypeFilter) => void;
  onFileFilterChange: (value: FileFilter) => void;
  onSizeFilterChange?: (value: GallerySize | null) => void;
  onAspectFilterChange?: (value: string | null) => void;
  onExtensionFilterChange?: (value: string | null) => void;
  onRangeChange?: (axis: RangeAxis, range: GalleryRange | null) => void;
  onResetFilters?: () => void;
  rangeControls: RangeControls;
  /** Optional trailing slot, unused in the Files view. */
  trailing?: ReactNode;
}

function ToolbarSearch({
  value,
  regex,
  onQueryChange,
  onRegexChange,
}: {
  value: string;
  regex: boolean;
  onQueryChange: (value: string) => void;
  onRegexChange: (value: boolean) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const hasValue = value.trim().length > 0;
  // Checked on every keystroke so an invalid pattern flags immediately.
  const regexError = regex ? searchRegexError(value) : null;
  const errorText = regexError && `Invalid regular expression: ${regexError}`;

  const focusSearch = () => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  };

  useGlobalShortcut(
    SHORTCUTS.search,
    (event) => {
      // A typed slash belongs to whatever field has focus; only Ctrl+F reaches in.
      if (event.key === "/" && isEditableTarget(event)) return false;
      focusSearch();
    },
    { inEditable: true },
  );

  return (
    <Tooltip
      open={Boolean(errorText)}
      content={<span className="toolbar__search-error">{errorText}</span>}
      disabled={!errorText}
    >
      <span
        className={classNames(
          "toolbar__search",
          regex && "toolbar__search--mono",
          hasValue && "toolbar__search--filtering",
          errorText && "toolbar__search--invalid",
        )}
      >
        <Icon icon={iconSearch} className="toolbar__search-icon" />
        <input
          ref={inputRef}
          type="search"
          className="toolbar__search-input"
          value={value}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            if (value) onQueryChange("");
            else event.currentTarget.blur();
          }}
          placeholder="Search names and captions"
          aria-label="Search captions and file names"
          aria-keyshortcuts={ariaKeyShortcuts(SHORTCUTS.search)}
          aria-invalid={errorText ? true : undefined}
          aria-describedby={errorText ? errorId : undefined}
        />
        {errorText && (
          <span id={errorId} className="toolbar__search-error-text">
            {errorText}
          </span>
        )}
        {hasValue && (
          <button
            type="button"
            className="toolbar__search-clear"
            aria-label="Clear search"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onQueryChange("")}
          >
            <Icon icon={iconX} className="toolbar__search-clear-icon" />
          </button>
        )}
        <IconButton
          icon={iconAsterisk}
          label="Toggle regular expression search"
          tooltip="Regular expression"
          size="2xs"
          variant="ghost"
          className="toolbar__search-button toolbar__search-regex"
          pressed={regex}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onRegexChange(!regex)}
        />
      </span>
    </Tooltip>
  );
}

const noop = () => {};

function ViewSegmented({
  value,
  onChange,
}: {
  value: GalleryDisplayMode;
  onChange: (value: GalleryDisplayMode) => void;
}) {
  const context = {
    hasGallery: true,
    displayMode: value,
    onDisplayModeChange: onChange,
    onToggleSidebar: noop,
  };
  const entries = DISPLAY_MODE_COMMANDS.flatMap((command) => {
    const resolved = resolveCommand(command, context);
    return resolved ? [{ command, resolved }] : [];
  });

  return (
    <div className="toolbar__view" role="radiogroup" aria-label="View">
      {entries.map(({ command, resolved }) => {
        const checked = resolved.disabled;
        const shortcut = SHORTCUTS[command.shortcut];
        return (
          <Tooltip
            key={command.id}
            content={<ShortcutHint shortcut={shortcut}>{command.menuLabel}</ShortcutHint>}
            placement="bottom"
          >
            <button
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={command.ariaLabel}
              aria-keyshortcuts={ariaKeyShortcuts(shortcut)}
              tabIndex={checked ? 0 : -1}
              className="toolbar__view-btn"
              onClick={(event) => {
                if (event.detail > 0) event.currentTarget.blur();
                resolved.run();
              }}
              onKeyDown={(event) => {
                const delta =
                  event.key === "ArrowRight" || event.key === "ArrowDown"
                    ? 1
                    : event.key === "ArrowLeft" || event.key === "ArrowUp"
                      ? -1
                      : 0;
                if (!delta) return;
                event.preventDefault();
                event.stopPropagation();
                const current = entries.findIndex((entry) => entry.command.mode === value);
                const next = entries[(current + delta + entries.length) % entries.length];
                next.resolved.run();
                const group = event.currentTarget.closest('[role="radiogroup"]');
                requestAnimationFrame(() =>
                  group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus(),
                );
              }}
            >
              <Icon icon={resolved.icon} className="toolbar__view-icon" />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}

export function Toolbar({
  searchQuery,
  searchRegex,
  sort,
  defaultSort,
  filter,
  filterCounts,
  mediaTypeFilter,
  mediaTypeFilterCounts,
  fileFilter,
  fileFilterCounts,
  sizeFilter = null,
  aspectFilter = null,
  extensionFilter = null,
  filteredCount,
  displayMode,
  onDisplayModeChange,
  badges,
  onBadgesChange,
  pictureSize = PICTURE_SIZE_DEFAULT,
  onPictureSizeChange,
  onSearchQueryChange,
  onSearchRegexChange,
  onSortChange,
  onFilterChange,
  onMediaTypeFilterChange,
  onFileFilterChange,
  onSizeFilterChange,
  onAspectFilterChange,
  onExtensionFilterChange,
  onRangeChange,
  onResetFilters,
  rangeControls,
  trailing,
}: ToolbarProps) {
  const handleRangeChange = (axis: RangeAxis, range: GalleryRange | null) => {
    if (onRangeChange) {
      onRangeChange(axis, range);
      return;
    }
    const next: GalleryRanges = { ...rangeControls.ranges };
    if (range) next[axis] = range;
    else delete next[axis];
    rangeControls.onRangesChange(next);
  };

  const handleResetFilters = () => {
    if (onResetFilters) {
      onResetFilters();
      return;
    }
    onMediaTypeFilterChange("all");
    onFilterChange("all");
    onFileFilterChange("all");
    onSizeFilterChange?.(null);
    onAspectFilterChange?.(null);
    onExtensionFilterChange?.(null);
    rangeControls.onRangesChange({});
  };

  return (
    <div className="toolbar">
      <ToolbarSearch
        value={searchQuery}
        regex={searchRegex}
        onQueryChange={onSearchQueryChange}
        onRegexChange={onSearchRegexChange}
      />

      <ToolbarFilterMenu
        searchQuery={searchQuery}
        filter={filter}
        filterCounts={filterCounts}
        mediaTypeFilter={mediaTypeFilter}
        mediaTypeFilterCounts={mediaTypeFilterCounts}
        fileFilter={fileFilter}
        fileFilterCounts={fileFilterCounts}
        sizeFilter={sizeFilter}
        aspectFilter={aspectFilter}
        extensionFilter={extensionFilter}
        filteredCount={filteredCount}
        onFilterChange={onFilterChange}
        onMediaTypeFilterChange={onMediaTypeFilterChange}
        onFileFilterChange={onFileFilterChange}
        onResetFilters={handleResetFilters}
        {...rangeControls}
      />

      <ActiveFilters
        inline
        filter={filter}
        mediaTypeFilter={mediaTypeFilter}
        fileFilter={fileFilter}
        sizeFilter={sizeFilter}
        aspectFilter={aspectFilter}
        extensionFilter={extensionFilter}
        ranges={rangeControls.ranges}
        onFilterChange={onFilterChange}
        onMediaTypeFilterChange={onMediaTypeFilterChange}
        onFileFilterChange={onFileFilterChange}
        onSizeFilterChange={onSizeFilterChange}
        onAspectFilterChange={onAspectFilterChange}
        onExtensionFilterChange={onExtensionFilterChange}
        onRangeChange={handleRangeChange}
        onClearFilters={handleResetFilters}
      />

      <ToolbarSortMenu value={sort} defaultValue={defaultSort} onChange={onSortChange} />

      {displayMode !== "list" && onPictureSizeChange && (
        <Tooltip content="Picture size">
          <label className="toolbar__zoomer">
            <Icon icon={iconImage} className="toolbar__zoomer-sm" />
            <input
              type="range"
              className="toolbar__zoomer-range"
              min={PICTURE_SIZE_MIN}
              max={PICTURE_SIZE_MAX}
              value={pictureSize}
              aria-label="Picture size"
              aria-valuetext={`${pictureSize} px`}
              onChange={(event) => onPictureSizeChange(Number(event.currentTarget.value))}
              onDoubleClick={() => onPictureSizeChange(PICTURE_SIZE_DEFAULT)}
            />
            <Icon icon={iconImage} className="toolbar__zoomer-lg" />
          </label>
        </Tooltip>
      )}

      {displayMode && onDisplayModeChange && (
        <ViewSegmented value={displayMode} onChange={onDisplayModeChange} />
      )}

      {displayMode && onDisplayModeChange && (
        <GalleryDisplayMenu
          value={displayMode}
          onChange={onDisplayModeChange}
          badges={badges}
          onBadgesChange={onBadgesChange}
          pictureSize={pictureSize}
          onPictureSizeChange={onPictureSizeChange}
        />
      )}

      {trailing}
    </div>
  );
}
