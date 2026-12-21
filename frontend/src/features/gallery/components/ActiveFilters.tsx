import { Button } from "@/shared/ui/Button";
import {
  RANGE_AXES,
  formatRange,
  isActiveRange,
  type FileFilter,
  type ItemFilter,
  type MediaTypeFilter,
  type GalleryRange,
  type GalleryRanges,
  type RangeAxis,
} from "@/features/gallery/lib/query";
import {
  FILTER_OPTIONS,
  MEDIA_TYPE_FILTER_OPTIONS,
  fileFilterLabel,
} from "@/features/gallery/lib/filters";
import { iconFilterX, iconX } from "@/shared/icons";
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
  aspectFilter?: string | null;
  extensionFilter?: string | null;
  ranges: GalleryRanges;
  onFilterChange: (value: ItemFilter) => void;
  onMediaTypeFilterChange: (value: MediaTypeFilter) => void;
  onFileFilterChange: (value: FileFilter) => void;
  onAspectFilterChange?: (value: string | null) => void;
  onExtensionFilterChange?: (value: string | null) => void;
  onRangeChange: (axis: RangeAxis, range: GalleryRange | null) => void;
  /** Every axis and range; the search has its own clear button. */
  onClearFilters: () => void;
}

/** A chip per active filter to remove it; the Media count already says how many files match. */
export function ActiveFilters({
  filter,
  mediaTypeFilter,
  fileFilter,
  aspectFilter = null,
  extensionFilter = null,
  ranges,
  onFilterChange,
  onMediaTypeFilterChange,
  onFileFilterChange,
  onAspectFilterChange,
  onExtensionFilterChange,
  onRangeChange,
  onClearFilters,
}: ActiveFiltersProps) {
  const activeRanges = RANGE_AXES.flatMap((axis) => {
    const range = ranges[axis];
    return isActiveRange(range) ? [{ axis, range }] : [];
  });
  const anyFilter =
    filter !== "all" ||
    mediaTypeFilter !== "all" ||
    fileFilter !== "all" ||
    aspectFilter !== null ||
    extensionFilter !== null ||
    activeRanges.length > 0;
  if (!anyFilter) return null;
  const captionLabel = FILTER_OPTIONS.find((option) => option.value === filter)?.label;
  const mediaTypeLabel = MEDIA_TYPE_FILTER_OPTIONS.find(
    (option) => option.value === mediaTypeFilter,
  )?.label;
  const extensionLabel = extensionFilter ? extensionFilter.replace(/^\./, "").toUpperCase() : null;

  return (
    <div className="active-filters">
      {filter !== "all" && (
        <Button
          iconEnd={iconX}
          onClick={() => onFilterChange("all")}
          aria-label={`Remove caption filter: ${captionLabel}`}
          variant="primary"
          size="xs"
        >
          {captionLabel}
        </Button>
      )}
      {mediaTypeFilter !== "all" && (
        <Button
          iconEnd={iconX}
          onClick={() => onMediaTypeFilterChange("all")}
          aria-label={`Remove media type filter: ${mediaTypeLabel}`}
          variant="primary"
          size="xs"
        >
          {mediaTypeLabel}
        </Button>
      )}
      {fileFilter !== "all" && (
        <Button
          iconEnd={iconX}
          onClick={() => onFileFilterChange("all")}
          aria-label={`Remove file filter: ${fileFilterLabel(fileFilter)}`}
          variant="primary"
          size="xs"
        >
          {fileFilterLabel(fileFilter)}
        </Button>
      )}
      {aspectFilter && onAspectFilterChange && (
        <Button
          iconEnd={iconX}
          onClick={() => onAspectFilterChange(null)}
          aria-label={`Remove aspect ratio filter: ${aspectFilter}`}
          variant="primary"
          size="xs"
        >
          {`Aspect ${aspectFilter}`}
        </Button>
      )}
      {extensionLabel && onExtensionFilterChange && (
        <Button
          iconEnd={iconX}
          onClick={() => onExtensionFilterChange(null)}
          aria-label={`Remove format filter: ${extensionLabel}`}
          variant="primary"
          size="xs"
        >
          {extensionLabel}
        </Button>
      )}
      {activeRanges.map(({ axis, range }) => (
        <Button
          iconEnd={iconX}
          key={axis}
          onClick={() => onRangeChange(axis, null)}
          aria-label={`Remove ${RANGE_CHIP_NAMES[axis]} range: ${formatRange(axis, range)}`}
          variant="primary"
          size="xs"
        >
          {formatRange(axis, range)}
        </Button>
      ))}
      <IconButton icon={iconFilterX} label="Clear filters" onClick={onClearFilters} size="xs" />
    </div>
  );
}
