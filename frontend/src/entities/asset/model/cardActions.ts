import { isCandidateItem } from "@/entities/asset/model/candidateReview";
import { isDuplicateItem } from "@/entities/asset/model/duplicates";
import { isResolvableIssueItem } from "@/entities/asset/model/issues";
import { hasQualityFindings } from "@/entities/asset/model/quality";
import {
  isAudio,
  isEditableAudio,
  isEditableImage,
  isEditableVideo,
  isModel,
  isMotion,
  isVideoProjectVideo,
} from "@/entities/asset/model/itemKind";
import { isStarred } from "@/entities/asset/model/starPatch";
import type { Command, CommandSection } from "@/shared/commands/command";
import {
  iconArrowUpRight,
  iconCamera,
  iconCheck,
  iconClapperboard,
  iconCopy,
  iconCopyCheck,
  iconFiles,
  iconFolderInput,
  iconMaximize2,
  iconMessageSquareWarning,
  iconOctagonAlert,
  iconSliders,
  iconSquareSplitHorizontal,
  iconStar,
  iconTextCursorInput,
  iconTrash2,
  type AppIcon,
} from "@/shared/icons";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";

export interface CardActionSpec {
  label: string;
  icon: AppIcon;
  danger?: boolean;
  applies: (item: GalleryItem) => boolean;
}

export interface CardActionCommandContext {
  item: GalleryItem;
  enabledActions: readonly GalleryCardAction[];
  selectionMode: boolean;
  copied: boolean;
  copiedLabel: string;
  onOpen: (path: string) => void;
  onCopyCaption: (text: string) => void;
  /** Everything besides Open and Copy caption stays hidden when omitted. */
  onAction?: (action: GalleryCardAction, item: GalleryItem) => void;
}

export interface CardActionCommand extends Command<CardActionCommandContext> {
  readonly action: GalleryCardAction;
  readonly catalogLabel: string;
  readonly catalogIcon: AppIcon;
  readonly applies: (item: GalleryItem) => boolean;
}

const anyItem = () => true;

interface CardActionDefinition extends CardActionSpec {
  action: GalleryCardAction;
  section?: CommandSection;
  title?: (context: CardActionCommandContext) => string;
  commandIcon?: (context: CardActionCommandContext) => AppIcon;
  requiresActionHandler?: boolean;
  run?: (context: CardActionCommandContext) => void;
}

function defineCardAction(def: CardActionDefinition): CardActionCommand {
  const requiresHandler = def.requiresActionHandler ?? true;
  return {
    action: def.action,
    catalogLabel: def.label,
    catalogIcon: def.icon,
    applies: def.applies,
    id: `card:${def.action}`,
    section: def.section ?? "app",
    title: def.title ?? (() => def.label),
    icon: def.commandIcon ?? def.icon,
    danger: def.danger,
    state: (context) => {
      if (context.selectionMode) return def.action === "open" ? "enabled" : "hidden";
      if (!context.enabledActions.includes(def.action)) return "hidden";
      if (!def.applies(context.item)) return "hidden";
      if (requiresHandler && !context.onAction) return "hidden";
      return "enabled";
    },
    run: def.run ?? ((context) => context.onAction?.(def.action, context.item)),
  };
}

/**
 * In catalog display order: the card action bar and Settings checklist both follow this list,
 * never the order stored in user preferences.
 */
export const CARD_ACTION_COMMANDS: readonly CardActionCommand[] = [
  defineCardAction({
    action: "star",
    label: "Star",
    icon: iconStar,
    applies: (item) => !isModel(item.file),
    title: (context) => (isStarred(context.item) ? "Unstar" : "Star"),
  }),
  defineCardAction({
    action: "open",
    label: "Open",
    icon: iconMaximize2,
    applies: anyItem,
    requiresActionHandler: false,
    run: (context) => context.onOpen(context.item.file.path),
  }),
  defineCardAction({
    action: "open_in_video_editor",
    label: "Open in video editor",
    icon: iconClapperboard,
    applies: isVideoProjectVideo,
  }),
  defineCardAction({
    action: "open_in_image_preview",
    label: "Open in image preview",
    icon: iconArrowUpRight,
    applies: (item) => !isMotion(item) && !isAudio(item),
  }),
  defineCardAction({
    action: "edit",
    label: "Edit",
    icon: iconSliders,
    applies: (item) => isEditableImage(item) || isEditableVideo(item) || isEditableAudio(item),
  }),
  defineCardAction({
    action: "save_frame",
    label: "Save a frame as JPG",
    icon: iconCamera,
    applies: isMotion,
  }),
  defineCardAction({
    action: "copy_caption",
    label: "Copy caption",
    icon: iconCopy,
    applies: (item) => Boolean(item.caption.description),
    requiresActionHandler: false,
    title: (context) => (context.copied ? context.copiedLabel : "Copy caption"),
    commandIcon: (context) => (context.copied ? iconCheck : iconCopy),
    run: (context) => context.onCopyCaption(context.item.caption.description ?? ""),
  }),
  defineCardAction({
    action: "copy_file",
    label: "Copy file",
    icon: iconFiles,
    applies: anyItem,
  }),
  defineCardAction({
    action: "move_file",
    label: "Move file",
    icon: iconFolderInput,
    applies: anyItem,
  }),
  defineCardAction({
    action: "rename_file",
    label: "Rename file",
    icon: iconTextCursorInput,
    applies: anyItem,
  }),
  defineCardAction({
    action: "resolve_issue",
    section: "review",
    label: "Resolve issue",
    icon: iconMessageSquareWarning,
    applies: isResolvableIssueItem,
  }),
  defineCardAction({
    action: "review_candidate",
    section: "review",
    label: "Review candidate",
    icon: iconSquareSplitHorizontal,
    applies: isCandidateItem,
  }),
  defineCardAction({
    action: "resolve_duplicate",
    section: "review",
    label: "Resolve duplicate",
    icon: iconCopyCheck,
    applies: isDuplicateItem,
  }),
  defineCardAction({
    action: "review_quality",
    section: "review",
    label: "Review quality",
    icon: iconOctagonAlert,
    applies: hasQualityFindings,
  }),
  defineCardAction({
    action: "delete",
    label: "Delete",
    icon: iconTrash2,
    danger: true,
    applies: anyItem,
  }),
];

export const CARD_ACTION_IDS: readonly GalleryCardAction[] = CARD_ACTION_COMMANDS.map(
  (command) => command.action,
);

/** Catalog metadata indexed by action id, derived directly from `CARD_ACTION_COMMANDS`. */
export const CARD_ACTIONS: Record<GalleryCardAction, CardActionSpec> = Object.fromEntries(
  CARD_ACTION_COMMANDS.map((command) => [
    command.action,
    {
      label: command.catalogLabel,
      icon: command.catalogIcon,
      ...(command.danger ? { danger: true } : {}),
      applies: command.applies,
    } satisfies CardActionSpec,
  ]),
) as Record<GalleryCardAction, CardActionSpec>;

/** Selecting owns the card click, so only Open stays: it is the one way left to the viewer. */
export function cardActionsFor(
  item: GalleryItem,
  enabled: readonly GalleryCardAction[],
  selectionMode: boolean,
): GalleryCardAction[] {
  if (selectionMode) return ["open"];
  return CARD_ACTION_COMMANDS.filter(
    (command) => enabled.includes(command.action) && command.applies(item),
  ).map((command) => command.action);
}

export function withCardAction(
  enabled: readonly GalleryCardAction[],
  action: GalleryCardAction,
  on: boolean,
): GalleryCardAction[] {
  return CARD_ACTION_IDS.filter((id) => (id === action ? on : enabled.includes(id)));
}
