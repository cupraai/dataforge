import { isCandidateItem } from "@/features/gallery/lib/candidateReview";
import { isDuplicateItem } from "@/features/gallery/lib/duplicates";
import { isResolvableIssueItem } from "@/features/gallery/lib/issues";
import { hasQualityFindings } from "@/features/gallery/lib/quality";
import {
  isAudio,
  isEditableAudio,
  isEditableImage,
  isEditableVideo,
  isModel,
  isMotion,
  isVideoProjectVideo,
} from "@/features/gallery/lib/itemKind";
import {
  iconArrowUpRight,
  iconCamera,
  iconClapperboard,
  iconCopy,
  iconFiles,
  iconMaximize2,
  iconCopyCheck,
  iconOctagonAlert,
  iconFolderInput,
  iconMessageSquareWarning,
  iconTextCursorInput,
  iconSquareSplitHorizontal,
  iconSliders,
  iconStar,
  iconTrash2,
  type AppIcon,
} from "@/shared/icons";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";

interface CardActionSpec {
  label: string;
  icon: AppIcon;
  danger?: boolean;
  applies: (item: GalleryItem) => boolean;
}

const anyItem = () => true;

/** In display order: the bar and the settings checklist both follow this, never the saved list. */
export const CARD_ACTIONS: Record<GalleryCardAction, CardActionSpec> = {
  star: { label: "Star", icon: iconStar, applies: (item) => !isModel(item) },
  open: { label: "Open", icon: iconMaximize2, applies: anyItem },
  open_in_video_editor: {
    label: "Open in video editor",
    icon: iconClapperboard,
    applies: isVideoProjectVideo,
  },
  open_in_image_preview: {
    label: "Open in image preview",
    icon: iconArrowUpRight,
    applies: (item) => !isMotion(item) && !isAudio(item),
  },
  edit: {
    label: "Edit",
    icon: iconSliders,
    applies: (item) => isEditableImage(item) || isEditableVideo(item) || isEditableAudio(item),
  },
  save_frame: { label: "Save a frame as JPG", icon: iconCamera, applies: isMotion },
  copy_caption: {
    label: "Copy caption",
    icon: iconCopy,
    applies: (item) => Boolean(item.description),
  },
  copy_file: { label: "Copy file", icon: iconFiles, applies: anyItem },
  move_file: { label: "Move file", icon: iconFolderInput, applies: anyItem },
  rename_file: { label: "Rename file", icon: iconTextCursorInput, applies: anyItem },
  resolve_issue: {
    label: "Resolve issue",
    icon: iconMessageSquareWarning,
    applies: isResolvableIssueItem,
  },
  review_candidate: {
    label: "Review candidate",
    icon: iconSquareSplitHorizontal,
    applies: isCandidateItem,
  },
  resolve_duplicate: { label: "Resolve duplicate", icon: iconCopyCheck, applies: isDuplicateItem },
  review_quality: { label: "Review quality", icon: iconOctagonAlert, applies: hasQualityFindings },
  delete: { label: "Delete", icon: iconTrash2, danger: true, applies: anyItem },
};

export const CARD_ACTION_IDS = Object.keys(CARD_ACTIONS) as GalleryCardAction[];

/** Selecting owns the card click, so only Open stays: it is the one way left to the viewer. */
export function cardActionsFor(
  item: GalleryItem,
  enabled: readonly GalleryCardAction[],
  selectionMode: boolean,
): GalleryCardAction[] {
  if (selectionMode) return ["open"];
  return CARD_ACTION_IDS.filter((id) => enabled.includes(id) && CARD_ACTIONS[id].applies(item));
}

export function withCardAction(
  enabled: readonly GalleryCardAction[],
  action: GalleryCardAction,
  on: boolean,
): GalleryCardAction[] {
  return CARD_ACTION_IDS.filter((id) => (id === action ? on : enabled.includes(id)));
}
