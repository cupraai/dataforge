import { CARD_ACTIONS, cardActionsFor } from "@/features/gallery/lib/cardActions";
import { isStarred } from "@/features/starred/lib/starPatch";
import { useCopyFeedback } from "@/shared/hooks/useCopyFeedback";
import { useRovingToolbar } from "@/shared/hooks/useRovingToolbar";
import { iconCheck, type AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

interface CardAction {
  id: GalleryCardAction;
  label: string;
  icon: AppIcon;
  danger?: boolean;
  copied?: boolean;
  /** Set only on a toggle, such as Star. */
  pressed?: boolean;
  run: () => void;
}

interface GalleryCardActionsProps {
  item: GalleryItem;
  displayMode: "large" | "small";
  selectionMode: boolean;
  cardActions: readonly GalleryCardAction[];
  onOpen: (path: string) => void;
  onCopyCaptionFailed?: () => void;
  /** Everything but Open and Copy caption, which stay hidden without it. */
  onAction?: (action: GalleryCardAction, item: GalleryItem) => void;
}

/** Beside the card button, never inside it; one tab stop, arrows move within. */
export function GalleryCardActions({
  item,
  displayMode,
  selectionMode,
  cardActions,
  onOpen,
  onCopyCaptionFailed,
  onAction,
}: GalleryCardActionsProps) {
  const { copyState, copyLabel, copyText } = useCopyFeedback();

  const actions: CardAction[] = [];
  for (const id of cardActionsFor(item, cardActions, selectionMode)) {
    const { label, icon, danger } = CARD_ACTIONS[id];
    if (id === "open") {
      actions.push({ id, label, icon, run: () => onOpen(item.path) });
    } else if (id === "copy_caption") {
      const copied = copyState === "copied";
      actions.push({
        id,
        label: copied ? copyLabel : label,
        icon: copied ? iconCheck : icon,
        copied,
        run: () => {
          void copyText(item.description ?? "").then((succeeded) => {
            if (!succeeded) onCopyCaptionFailed?.();
          });
        },
      });
    } else if (id === "star" && onAction) {
      const starred = isStarred(item);
      actions.push({
        id,
        label: starred ? "Unstar" : label,
        icon,
        pressed: starred,
        run: () => onAction(id, item),
      });
    } else if (onAction) {
      actions.push({ id, label, icon, danger, run: () => onAction(id, item) });
    }
  }

  const toolbar = useRovingToolbar(actions.length);
  if (actions.length === 0) return null;

  return (
    <div className={classNames("card-actions", `card-actions--${displayMode}`)}>
      {/* oxlint-disable-next-line
          jsx-a11y/interactive-supports-focus
          -- roving tabindex; the buttons take focus */}
      <div
        className="card-actions__bar"
        role="toolbar"
        aria-label={`Actions for ${item.name}`}
        onKeyDown={toolbar.onKeyDown}
      >
        {actions.map((action, index) => (
          <Tooltip key={action.id} content={action.label} placement="top">
            <button
              {...toolbar.buttonProps(index)}
              type="button"
              className={classNames(
                "card-actions__button",
                action.danger && "card-actions__button--danger",
                action.copied && "card-actions__button--copied",
                action.pressed && "card-actions__button--pressed",
              )}
              aria-label={action.label}
              aria-pressed={action.pressed}
              onClick={action.run}
            >
              <Icon icon={action.icon} />
            </button>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
