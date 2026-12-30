import { useMemo, useState } from "react";
import {
  FILE_FILTER_OPTIONS,
  FILTER_AXIS_LABELS,
  FILTER_OPTIONS,
  MEDIA_TYPE_FILTER_OPTIONS,
  fileFilterLabel,
  type FilterOption,
} from "@/entities/folder/filters";
import {
  RANGE_AXES,
  applyRanges,
  formatRange,
  invertFileFilter,
  isActiveRange,
  isInvertedFileFilter,
  rangeValue,
  type FileFilter,
  type GalleryRange,
  type GalleryRanges,
  type GallerySize,
  type ItemFilter,
  type MediaTypeFilter,
  type RangeAxis,
} from "@/entities/folder/query";
import { RESET_FILTERS_COMMAND } from "@/features/gallery/galleryCommands";
import { resolveCommand } from "@/shared/commands/command";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconListFilter, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatCount, formatDimensions } from "@/shared/lib/format";
import { DURATION_QUICK_MS } from "@/shared/lib/motion";
import type { GalleryItem } from "@/shared/types";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { Button } from "@/shared/ui/Button";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { RangeChart, type ChartRange } from "@/shared/ui/RangeChart";
import { Switch } from "@/shared/ui/Switch";
import { Tooltip } from "@/shared/ui/Tooltip";

const RANGE_CHART_SPEC: Record<
  RangeAxis,
  { label: string; bins: readonly number[]; unit: string }
> = {
  megapixels: {
    label: "Megapixels",
    bins: [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5],
    unit: " MP",
  },
  caption_length: {
    label: "Caption length",
    bins: [0, 40, 80, 120, 160, 200, 240, 280, 320, 360, 400],
    unit: " chars",
  },
  duration: {
    label: "Duration",
    bins: [0, 1, 2, 4, 7, 10, 15, 30, 60],
    unit: " s",
  },
};

const PANEL_RANGE_ORDER: readonly RangeAxis[] = ["megapixels", "caption_length", "duration"];

/** The range filters, threaded through the toolbar as one prop. */
export interface RangeControls {
  ranges: GalleryRanges;
  onRangesChange: (ranges: GalleryRanges) => void;
  /** What every filter but the ranges keeps, which the range charts graph and count. */
  rangeBaseItems: () => GalleryItem[];
}

interface ToolbarFilterMenuProps extends RangeControls {
  searchQuery: string;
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
  onFilterChange: (value: ItemFilter) => void;
  onMediaTypeFilterChange: (value: MediaTypeFilter) => void;
  onFileFilterChange: (value: FileFilter) => void;
  onResetFilters?: () => void;
}

function optionLabelFor(
  options: ReadonlyArray<{ value: string; label: string }>,
  value: string,
): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function filterRowAriaLabel(ariaLabel: string, count: number, searchQuery: string): string {
  const trimmed = searchQuery.trim();
  if (!trimmed) return `${ariaLabel} (${count})`;
  return `${ariaLabel} (${count} matching "${trimmed}")`;
}

function toChartRange(range: GalleryRange | null | undefined): ChartRange | null {
  if (!isActiveRange(range)) return null;
  return [range.min ?? 0, range.max ?? null];
}

function fromChartRange(range: ChartRange | null): GalleryRange | null {
  if (!range) return null;
  const min = range[0] > 0 ? range[0] : null;
  const max = range[1];
  if (min === null && max === null) return null;
  return { min, max };
}

function FilterRow<T extends string>({
  option,
  label,
  ariaLabel,
  count,
  active,
  searchQuery,
  onSelect,
}: {
  option: FilterOption<T>;
  label?: string;
  ariaLabel?: string;
  count: number;
  active: boolean;
  searchQuery: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={classNames("filter-panel__row", active && "filter-panel__row--on")}
      aria-pressed={active}
      aria-label={filterRowAriaLabel(ariaLabel ?? option.ariaLabel, count, searchQuery)}
      onClick={onSelect}
    >
      <Icon icon={option.icon} className="filter-panel__row-icon" />
      <span className="filter-panel__row-label">{label ?? option.label}</span>
      <em className="filter-panel__row-count">{formatCount(count)}</em>
    </button>
  );
}

const FILE_ROWS = FILE_FILTER_OPTIONS.filter((option) => option.value !== "all");

export function ToolbarFilterMenu({
  searchQuery,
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
  onFilterChange,
  onMediaTypeFilterChange,
  onFileFilterChange,
  onResetFilters,
  ranges,
  onRangesChange,
  rangeBaseItems,
}: ToolbarFilterMenuProps) {
  const menu = usePopupMenu();
  const { open, close, rootRef, panelRef, menuId, triggerProps } = menu;
  const [invertWithoutFilter, setInvertWithoutFilter] = useState(false);

  const fileFiltersInverted =
    fileFilter === "all" ? invertWithoutFilter : isInvertedFileFilter(fileFilter);

  const toggleFileFiltersInverted = (next: boolean) => {
    setInvertWithoutFilter(next);
    if (fileFilter !== "all") onFileFilterChange(invertFileFilter(fileFilter));
  };

  const toggleFileRow = (value: FileFilter) => {
    setInvertWithoutFilter(fileFiltersInverted);
    onFileFilterChange(fileFilter === value ? "all" : value);
  };

  const activeLabels: string[] = [];
  if (mediaTypeFilter !== "all") {
    activeLabels.push(optionLabelFor(MEDIA_TYPE_FILTER_OPTIONS, mediaTypeFilter));
  }
  if (filter !== "all") {
    activeLabels.push(optionLabelFor(FILTER_OPTIONS, filter));
  }
  if (fileFilter !== "all") {
    activeLabels.push(fileFilterLabel(fileFilter));
  }
  if (sizeFilter) activeLabels.push(formatDimensions(sizeFilter.width, sizeFilter.height));
  if (aspectFilter) activeLabels.push(`Aspect ${aspectFilter}`);
  if (extensionFilter) activeLabels.push(extensionFilter.replace(/^\./, "").toUpperCase());
  for (const axis of RANGE_AXES) {
    const range = ranges[axis];
    if (isActiveRange(range)) activeLabels.push(formatRange(axis, range));
  }

  const activeCount = activeLabels.length;
  const filtering = activeCount > 0;
  const tooltip = filtering
    ? `Filtering by ${activeLabels.join(" & ")}`
    : "Filter by media type, caption status, files and ranges";

  // Read range base items only while the panel is open so large folders skip histogram prep at rest.
  const baseItems = useMemo(() => (open ? rangeBaseItems() : []), [open, rangeBaseItems]);
  const matchCount = filteredCount ?? applyRanges(baseItems, ranges).length;

  const setAxisRange = (axis: RangeAxis, next: GalleryRange | null) => {
    const updated: GalleryRanges = { ...ranges };
    if (next) updated[axis] = next;
    else delete updated[axis];
    onRangesChange(updated);
  };

  const resetAll = () => {
    if (onResetFilters) {
      onResetFilters();
      return;
    }
    onMediaTypeFilterChange("all");
    onFilterChange("all");
    onFileFilterChange("all");
    onRangesChange({});
  };
  const resetCommand = resolveCommand(RESET_FILTERS_COMMAND, {
    hasFolder: true,
    hasActiveFilters: filtering,
    onReset: resetAll,
  });

  return (
    <div ref={rootRef} className="toolbar__filter-menu">
      <Tooltip content={tooltip}>
        <Button
          icon={iconListFilter}
          pressed={filtering}
          className={classNames(
            "toolbar__filter-menu-trigger toolbar__lean",
            filtering && "toolbar__filter-menu-trigger--filtering toolbar__lean--counted",
          )}
          aria-label="Filter media"
          {...triggerProps}
          aria-haspopup="dialog"
        >
          <span className="toolbar__word">Filter{filtering ? " · " : ""}</span>
          {filtering ? <span className="toolbar__count">{activeCount}</span> : null}
        </Button>
      </Tooltip>

      <AnchoredLayer
        anchorRef={rootRef}
        floatingRef={panelRef}
        open={open}
        exitDuration={DURATION_QUICK_MS}
        id={menuId}
        role="dialog"
        label="Filters"
        placement="bottom-start"
        className="filter-panel"
      >
        <div className="filter-panel__cols">
          <section className="filter-panel__col" aria-label="Media type and caption">
            <h4 className="filter-panel__heading">{FILTER_AXIS_LABELS.mediaType}</h4>
            <div
              className="filter-panel__group"
              role="group"
              aria-label={FILTER_AXIS_LABELS.mediaType}
            >
              {MEDIA_TYPE_FILTER_OPTIONS.map((option) => (
                <FilterRow
                  key={option.value}
                  option={option}
                  label={option.value === "all" ? "All types" : option.label}
                  count={mediaTypeFilterCounts[option.value]}
                  active={mediaTypeFilter === option.value}
                  searchQuery={searchQuery}
                  onSelect={() => onMediaTypeFilterChange(option.value)}
                />
              ))}
            </div>

            <h4 className="filter-panel__heading">Caption</h4>
            <div
              className="filter-panel__group"
              role="group"
              aria-label={FILTER_AXIS_LABELS.caption}
            >
              {FILTER_OPTIONS.map((option) => (
                <FilterRow
                  key={option.value}
                  option={option}
                  label={option.value === "all" ? "Any" : option.label}
                  count={filterCounts[option.value]}
                  active={filter === option.value}
                  searchQuery={searchQuery}
                  onSelect={() => onFilterChange(option.value)}
                />
              ))}
            </div>
          </section>

          <section className="filter-panel__col" aria-label={FILTER_AXIS_LABELS.file}>
            <div className="filter-panel__heading-row">
              <h4 className="filter-panel__heading">{FILTER_AXIS_LABELS.file}</h4>
              <Switch
                size="sm"
                label="Invert"
                checked={fileFiltersInverted}
                onChange={toggleFileFiltersInverted}
                className="filter-panel__invert"
              />
            </div>
            <div className="filter-panel__group" role="group" aria-label={FILTER_AXIS_LABELS.file}>
              {FILE_ROWS.map(({ negation, ...option }) => {
                const shown = fileFiltersInverted && negation ? negation : option;
                return (
                  <FilterRow
                    key={option.value}
                    option={option}
                    label={shown.label}
                    ariaLabel={shown.ariaLabel}
                    count={fileFilterCounts[shown.value]}
                    active={fileFilter === shown.value}
                    searchQuery={searchQuery}
                    onSelect={() => toggleFileRow(shown.value)}
                  />
                );
              })}
            </div>
          </section>

          <section className="filter-panel__col filter-panel__col--wide" aria-label="Ranges">
            <div className="filter-panel__heading-row">
              <h4 className="filter-panel__heading">Ranges</h4>
              <span className="filter-panel__hint">Drag across the bars</span>
            </div>
            {PANEL_RANGE_ORDER.map((axis) => {
              const spec = RANGE_CHART_SPEC[axis];
              const range = ranges[axis];
              const active = isActiveRange(range);
              const otherRanges: GalleryRanges = {};
              for (const other of RANGE_AXES) {
                if (other !== axis && isActiveRange(ranges[other])) {
                  otherRanges[other] = ranges[other];
                }
              }
              const values = applyRanges(baseItems, otherRanges)
                .map((item) => rangeValue(item, axis))
                .filter((value): value is number => value !== null && value > 0);
              return (
                <div key={axis} className="filter-panel__range">
                  <div className="filter-panel__range-head">
                    <span className="filter-panel__range-label">{spec.label}</span>
                    <span
                      className={classNames(
                        "filter-panel__range-value",
                        active && "filter-panel__range-value--active",
                      )}
                    >
                      {active ? formatRange(axis, range) : "Any"}
                    </span>
                    {active && (
                      <IconButton
                        icon={iconX}
                        label={`Clear ${spec.label.toLowerCase()} range`}
                        size="2xs"
                        variant="ghost"
                        tooltip={false}
                        onClick={() => setAxisRange(axis, null)}
                      />
                    )}
                  </div>
                  <RangeChart
                    label={spec.label}
                    values={values}
                    bins={spec.bins}
                    value={toChartRange(range)}
                    unit={spec.unit}
                    height={40}
                    onChange={(next) => setAxisRange(axis, fromChartRange(next))}
                  />
                </div>
              );
            })}
          </section>
        </div>

        <footer className="filter-panel__footer">
          <span className="filter-panel__matches">
            {formatCount(matchCount)} {matchCount === 1 ? "file matches" : "files match"}
          </span>
          <span className="filter-panel__grow" aria-hidden="true" />
          <Button
            variant="text"
            onClick={resetCommand?.run}
            disabled={resetCommand?.disabled ?? true}
          >
            Reset all
          </Button>
          <Button onClick={close}>Close</Button>
        </footer>
      </AnchoredLayer>
    </div>
  );
}
