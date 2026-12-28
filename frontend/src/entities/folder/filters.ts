import type { AppIcon } from "@/shared/icons";
import { formatCount } from "@/shared/lib/format";
import {
  iconCircleCheck,
  iconCopyCheck,
  iconMessageSquareCheck,
  iconMessageSquareDashed,
  iconMessageSquareWarning,
  iconPencil,
  iconOctagonAlert,
  iconStamp,
  iconStar,
  iconSquareSplitHorizontal,
  iconSearch,
  iconImage,
  iconImages,
  iconVideo,
  iconAudioLines,
} from "@/shared/icons";
import type { FileFilter, ItemFilter, MediaTypeFilter } from "./query";

export interface FilterOption<T extends string> {
  value: T;
  label: string;
  ariaLabel: string;
  icon: AppIcon;
}

/** A Files choice; `negation` is its inverse, which the menu's Invert toggle swaps in. */
export interface FileFilterOption extends FilterOption<FileFilter> {
  negation?: Omit<FilterOption<FileFilter>, "icon">;
}

/** Group headings in the filter menu, reused as the axis name in quick action details. */
export const FILTER_AXIS_LABELS = {
  mediaType: "Media type",
  caption: "Caption status",
  file: "Files",
} as const;

export const FILTER_OPTIONS = [
  { value: "all" as const, label: "All", ariaLabel: "All media", icon: iconImages },
  {
    value: "captioned" as const,
    label: "Captioned",
    ariaLabel: "Captioned",
    icon: iconMessageSquareCheck,
  },
  {
    value: "issue" as const,
    label: "With issues",
    ariaLabel: "With issues",
    icon: iconMessageSquareWarning,
  },
  {
    value: "uncaptioned" as const,
    label: "Missing",
    ariaLabel: "Missing caption",
    icon: iconMessageSquareDashed,
  },
] satisfies ReadonlyArray<{
  value: ItemFilter;
  label: string;
  ariaLabel: string;
  icon: AppIcon;
}>;

export const FILE_FILTER_OPTIONS: readonly FileFilterOption[] = [
  { value: "all", label: "All", ariaLabel: "All files", icon: iconImages },
  {
    value: "starred",
    label: "Starred",
    ariaLabel: "Starred files",
    icon: iconStar,
    negation: {
      value: "not-starred",
      label: "Not starred",
      ariaLabel: "Files not starred",
    },
  },
  {
    value: "edited",
    label: "Edited",
    ariaLabel: "Edited files",
    icon: iconPencil,
    negation: {
      value: "not-edited",
      label: "Unedited",
      ariaLabel: "Unedited files",
    },
  },
  {
    value: "watermarked",
    label: "Watermarked",
    ariaLabel: "Watermarked files",
    icon: iconStamp,
    negation: {
      value: "not-watermarked",
      label: "Not watermarked",
      ariaLabel: "Files not watermarked",
    },
  },
  {
    value: "duplicates",
    label: "Duplicates",
    ariaLabel: "Duplicates",
    icon: iconCopyCheck,
    negation: {
      value: "not-duplicates",
      label: "No duplicate",
      ariaLabel: "Files not duplicated",
    },
  },
  {
    value: "quality",
    label: "Quality findings",
    ariaLabel: "Quality findings",
    icon: iconOctagonAlert,
    negation: {
      value: "not-quality",
      label: "No findings",
      ariaLabel: "Files without quality findings",
    },
  },
  {
    value: "candidates",
    label: "Candidates",
    ariaLabel: "ComfyUI candidates",
    icon: iconSquareSplitHorizontal,
    negation: {
      value: "not-candidates",
      label: "No candidate",
      ariaLabel: "Files without a ComfyUI candidate",
    },
  },
];

/** Every Files choice, each inverse right after its filter: for lookups and Quick actions. */
export const FILE_FILTER_CHOICES: readonly FilterOption<FileFilter>[] = FILE_FILTER_OPTIONS.flatMap(
  ({ negation, ...option }) => (negation ? [option, { ...negation, icon: option.icon }] : [option]),
);

export function fileFilterLabel(value: FileFilter): string {
  return FILE_FILTER_CHOICES.find((choice) => choice.value === value)?.label ?? value;
}

export const MEDIA_TYPE_FILTER_OPTIONS = [
  { value: "all" as const, label: "All", ariaLabel: "All types", icon: iconImages },
  { value: "image" as const, label: "Images", ariaLabel: "Images", icon: iconImage },
  { value: "video" as const, label: "Videos", ariaLabel: "Videos and GIFs", icon: iconVideo },
  { value: "audio" as const, label: "Audio", ariaLabel: "Audio", icon: iconAudioLines },
] satisfies ReadonlyArray<{
  value: MediaTypeFilter;
  label: string;
  ariaLabel: string;
  icon: AppIcon;
}>;

type FilterEmptyVariant = "default" | "success" | "muted";

export interface FilterEmptyState {
  icon: AppIcon;
  title: string;
  description: string;
  variant: FilterEmptyVariant;
}

/** No duplicates, findings or candidates is good news; "nothing edited" is only a fact. */
const FILE_FILTER_EMPTY: Record<
  Exclude<FileFilter, "all">,
  FilterEmptyState & { matchedTitle: string; matchedDescription: string }
> = {
  starred: {
    icon: iconStar,
    variant: "muted",
    title: "No starred files",
    description: "Nothing in this folder is starred. Star a file from its card or the inspector.",
    matchedTitle: "No matching starred files",
    matchedDescription: "Nothing in this folder is starred and also kept by the caption filter.",
  },
  "not-starred": {
    icon: iconStar,
    variant: "muted",
    title: "Every file is starred",
    description: "Every file in this folder is starred.",
    matchedTitle: "No matching files without a star",
    matchedDescription: "Every file the caption filter keeps is starred.",
  },
  edited: {
    icon: iconPencil,
    variant: "muted",
    title: "No edited files",
    description: "Nothing in this folder has been edited. An edit keeps a backup of the original.",
    matchedTitle: "No matching edited files",
    matchedDescription:
      "Nothing in this folder has been edited and is also kept by the caption filter.",
  },
  "not-edited": {
    icon: iconPencil,
    variant: "muted",
    title: "No unedited files",
    description: "Every file in this folder has been edited.",
    matchedTitle: "No matching unedited files",
    matchedDescription: "Nothing in this folder is unedited and also kept by the caption filter.",
  },
  watermarked: {
    icon: iconStamp,
    variant: "muted",
    title: "No watermarked files",
    description:
      "Nothing in this folder has a copy in its watermarked folder. Run watermark to make some.",
    matchedTitle: "No matching watermarked files",
    matchedDescription:
      "Nothing in this folder is watermarked and also kept by the caption filter.",
  },
  "not-watermarked": {
    icon: iconCircleCheck,
    variant: "success",
    title: "All files watermarked",
    description: "Every file in this folder has a copy in its watermarked folder.",
    matchedTitle: "No matching files without a watermark",
    matchedDescription:
      "Nothing in this folder lacks a watermarked copy and is also kept by the caption filter.",
  },
  duplicates: {
    icon: iconCircleCheck,
    variant: "success",
    title: "No duplicates",
    description: "Nothing in this folder is flagged as a duplicate. Run find duplicates to check.",
    matchedTitle: "No matching duplicates",
    matchedDescription:
      "Nothing in this folder is both flagged as a duplicate and matched by the caption filter.",
  },
  "not-duplicates": {
    icon: iconCopyCheck,
    variant: "muted",
    title: "Only duplicates",
    description: "Every file in this folder is flagged as a duplicate.",
    matchedTitle: "No matching files outside the duplicates",
    matchedDescription: "Every file the caption filter keeps is flagged as a duplicate.",
  },
  quality: {
    icon: iconCircleCheck,
    variant: "success",
    title: "No quality findings",
    description:
      "Nothing in this folder is flagged. Run check quality to check, or again after edits.",
    matchedTitle: "No matching quality findings",
    matchedDescription:
      "Nothing in this folder is both flagged by check quality and matched by the caption filter.",
  },
  "not-quality": {
    icon: iconOctagonAlert,
    variant: "muted",
    title: "Every file has findings",
    description: "Every file in this folder is flagged by check quality.",
    matchedTitle: "No matching files without findings",
    matchedDescription: "Every file the caption filter keeps is flagged by check quality.",
  },
  candidates: {
    icon: iconCircleCheck,
    variant: "success",
    title: "No candidates",
    description:
      "Nothing in this folder has a candidate waiting. Run a ComfyUI workflow that edits files to create some.",
    matchedTitle: "No matching candidates",
    matchedDescription:
      "Nothing in this folder has a candidate waiting that the caption filter also keeps.",
  },
  "not-candidates": {
    icon: iconSquareSplitHorizontal,
    variant: "muted",
    title: "Every file has a candidate",
    description: "Every file in this folder has a ComfyUI candidate waiting for review.",
    matchedTitle: "No matching files without a candidate",
    matchedDescription: "Every file the caption filter keeps has a candidate waiting.",
  },
};

export function getFilterEmptyState(options: {
  filter: ItemFilter;
  mediaTypeFilter: MediaTypeFilter;
  fileFilter: FileFilter;
  searchQuery: string;
  /** Why the regex search does not compile; it then matches nothing. */
  searchError?: string | null;
  /** The regex search ran out of time, so it matches nothing. */
  searchTooSlow?: boolean;
  hasFilterMatches: boolean;
  /** A range is active, so "the folder has none" claims below would be unfounded. */
  hasRanges?: boolean;
  imageCount: number;
  videoCount: number;
  audioCount: number;
  /** Every file of the folder; all of them are hidden while this state shows. */
  totalCount: number;
}): FilterEmptyState {
  const hiddenText = `${formatCount(options.totalCount)} ${
    options.totalCount === 1 ? "file is" : "files are"
  } hidden by the search or filters.`;
  const trimmedSearch = options.searchQuery.trim();
  const hasActiveSearch = trimmedSearch.length > 0;

  if (hasActiveSearch && options.searchError) {
    return {
      icon: iconSearch,
      title: "Invalid regular expression",
      description: `${options.searchError}. Fix the pattern, or turn off regular expressions to search for the text as typed.`,
      variant: "muted",
    };
  }

  if (hasActiveSearch && options.searchTooSlow) {
    return {
      icon: iconSearch,
      title: "Pattern too slow",
      description:
        "This pattern took too long to check, so nothing is shown. Simplify it, or turn off regular expressions to search for the text as typed.",
      variant: "muted",
    };
  }

  if (hasActiveSearch && options.hasFilterMatches) {
    return {
      icon: iconSearch,
      title: "No files match",
      description: hiddenText,
      variant: "muted",
    };
  }

  if (options.mediaTypeFilter === "video" && options.videoCount === 0) {
    return {
      icon: iconVideo,
      title: "No videos",
      description: "This folder has no supported video or GIF files.",
      variant: "muted",
    };
  }

  if (options.mediaTypeFilter === "audio" && options.audioCount === 0) {
    return {
      icon: iconAudioLines,
      title: "No audio",
      description: "This folder has no supported audio files.",
      variant: "muted",
    };
  }

  if (options.mediaTypeFilter === "image" && options.imageCount === 0) {
    return {
      icon: iconImage,
      title: "No images",
      description: "This folder has no supported image files.",
      variant: "muted",
    };
  }

  if (options.hasRanges) {
    return {
      icon: iconSearch,
      title: "No files match",
      description: hiddenText,
      variant: "muted",
    };
  }

  // Files axis first: "All files captioned" misdirects when nothing here is a duplicate.
  if (options.fileFilter !== "all") {
    const empty = FILE_FILTER_EMPTY[options.fileFilter];

    // Caption filter first, or this claims "No duplicates" when the caption filter hides them.
    if (options.filter !== "all") {
      return {
        icon: iconSearch,
        title: empty.matchedTitle,
        description: empty.matchedDescription,
        variant: "muted",
      };
    }

    return {
      icon: empty.icon,
      title: empty.title,
      description: empty.description,
      variant: empty.variant,
    };
  }

  if (options.filter === "uncaptioned") {
    if (options.mediaTypeFilter !== "all") {
      return {
        icon: iconSearch,
        title: "No uncaptioned matches",
        description: "Every file matching the media type filter already has caption text.",
        variant: "muted",
      };
    }
    return {
      icon: iconCircleCheck,
      title: "All files captioned",
      description: "Every file in this folder has caption text. Nothing is missing.",
      variant: "success",
    };
  }

  if (options.filter === "issue") {
    if (options.mediaTypeFilter !== "all") {
      return {
        icon: iconSearch,
        title: "No matching files with issues",
        description: "None of the files matching the media type filter have caption issues.",
        variant: "muted",
      };
    }
    return {
      icon: iconCircleCheck,
      title: "No files with issues",
      description: "None of the files in this folder have caption issues.",
      variant: "success",
    };
  }

  if (options.filter === "captioned") {
    if (options.mediaTypeFilter !== "all") {
      return {
        icon: iconMessageSquareDashed,
        title: "No captioned matches",
        description: "None of the files matching the media type filter have caption text yet.",
        variant: "muted",
      };
    }
    return {
      icon: iconMessageSquareDashed,
      title: "No captioned files",
      description: "None of the files in this folder have caption text yet.",
      variant: "default",
    };
  }

  return {
    icon: iconImages,
    title: "No files match",
    description: hiddenText,
    variant: "muted",
  };
}
