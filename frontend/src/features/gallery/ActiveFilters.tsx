import {
  RANGE_AXES,
  formatRange,
  isActiveRange,
  type FileFilter,
  type ItemFilter,
  type MediaTypeFilter,
  type GalleryRange,
  type GalleryRanges,
  type GallerySize,
  type RangeAxis,
} from "@/features/gallery/lib/query";
import {
  FILTER_OPTIONS,
  MEDIA_TYPE_FILTER_OPTIONS,
  fileFilterLabel,
} from "@/features/gallery/lib/filters";
import { iconFilterX, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { formatDimensions } from "@/shared/lib/format";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";

const RANGE_CHIP_NAMES: Record<RangeAxis, string> = {
  megapixels: "megapixels",
  duration: "duration",
  caption_length: "caption length",
};

interface ActiveFiltersProps {
  filter: ItemFilter;
  mediaTypeFilter: MediaTypeFilter;
  fileFilter: FileFilter;
  sizeFilter?: GallerySize | null;
  aspectFilter?: string | null;
  extensionFilter?: string | null;
  ranges: GalleryRanges;
  onFilterChange: (value: ItemFilter) => void;
  onMediaTypeFilterChange: (value: MediaTypeFilter) => void;
  onFileFilterChange: (value: FileFilter) => void;
  onSizeFilterChange?: (value: GallerySize | null) => void;
  onAspectFilterChange?: (value: string | null) => void;
  onExtensionFilterChange?: (value: string | null) => void;
  onRangeChange: (axis: RangeAxis, range: GalleryRange | null) => void;
  /** Every axis and range; the search has its own clear button. */
  onClearFilters: () => void;
  /** Inline inside the toolbar: single-line overflow clip, without a redundant clear-all icon. */
  inline?: boolean;
}

function FilterChip({
  label,
  ariaLabel,
  onRemove,
}: {
  label: string;
  ariaLabel: string;
  onRemove: () => void;
}) {
  return (
    <span className="filter-chip">
      <button type="button" className="filter-chip__btn" aria-label={ariaLabel} onClick={onRemove}>
        <span className="filter-chip__label">{label}</span>
        <Icon icon={iconX} className="filter-chip__x" />
      </button>
    </span>
  );
}

/** One removable chip per active filter. */
export function ActiveFilters({
  filter,
  mediaTypeFilter,
  fileFilter,
  sizeFilter = null,
  aspectFilter = null,
  extensionFilter = null,
  ranges,
  onFilterChange,
  onMediaTypeFilterChange,
  onFileFilterChange,
  onSizeFilterChange,
  onAspectFilterChange,
  onExtensionFilterChange,
  onRangeChange,
  onClearFilters,
  inline = false,
}: ActiveFiltersProps) {
  const activeRanges = RANGE_AXES.flatMap((axis) => {
    const range = ranges[axis];
    return isActiveRange(range) ? [{ axis, range }] : [];
  });
  const anyFilter =
    filter !== "all" ||
    mediaTypeFilter !== "all" ||
    fileFilter !== "all" ||
    sizeFilter !== null ||
    aspectFilter !== null ||
    extensionFilter !== null ||
    activeRanges.length > 0;
  if (!anyFilter && !inline) return null;

  const captionLabel = FILTER_OPTIONS.find((option) => option.value === filter)?.label ?? filter;
  const mediaTypeLabel =
    MEDIA_TYPE_FILTER_OPTIONS.find((option) => option.value === mediaTypeFilter)?.label ??
    mediaTypeFilter;
  const sizeLabel = sizeFilter ? formatDimensions(sizeFilter.width, sizeFilter.height) : null;
  const extensionLabel = extensionFilter ? extensionFilter.replace(/^\./, "").toUpperCase() : null;

  return (
    <div
      className={classNames("active-filters", inline && "active-filters--inline")}
      onBlur={(event) => {
        if (inline) event.currentTarget.scrollTop = 0;
      }}
    >
      {mediaTypeFilter !== "all" && (
        <FilterChip
          label={mediaTypeLabel}
          ariaLabel={`Remove media type filter: ${mediaTypeLabel}`}
          onRemove={() => onMediaTypeFilterChange("all")}
        />
      )}
      {filter !== "all" && (
        <FilterChip
          label={captionLabel}
          ariaLabel={`Remove caption filter: ${captionLabel}`}
          onRemove={() => onFilterChange("all")}
        />
      )}
      {fileFilter !== "all" && (
        <FilterChip
          label={fileFilterLabel(fileFilter)}
          ariaLabel={`Remove file filter: ${fileFilterLabel(fileFilter)}`}
          onRemove={() => onFileFilterChange("all")}
        />
      )}
      {sizeLabel && onSizeFilterChange && (
        <FilterChip
          label={sizeLabel}
          ariaLabel={`Remove size filter: ${sizeLabel}`}
          onRemove={() => onSizeFilterChange(null)}
        />
      )}
      {aspectFilter && onAspectFilterChange && (
        <FilterChip
          label={`Aspect ${aspectFilter}`}
          ariaLabel={`Remove aspect ratio filter: ${aspectFilter}`}
          onRemove={() => onAspectFilterChange(null)}
        />
      )}
      {extensionLabel && onExtensionFilterChange && (
        <FilterChip
          label={extensionLabel}
          ariaLabel={`Remove format filter: ${extensionLabel}`}
          onRemove={() => onExtensionFilterChange(null)}
        />
      )}
      {activeRanges.map(({ axis, range }) => (
        <FilterChip
          key={axis}
          label={formatRange(axis, range)}
          ariaLabel={`Remove ${RANGE_CHIP_NAMES[axis]} range: ${formatRange(axis, range)}`}
          onRemove={() => onRangeChange(axis, null)}
        />
      ))}
      {!inline && anyFilter && (
        <IconButton icon={iconFilterX} label="Clear filters" onClick={onClearFilters} size="xs" />
      )}
    </div>
  );
}
