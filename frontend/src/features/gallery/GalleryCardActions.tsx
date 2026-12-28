import { CARD_ACTION_COMMANDS } from "@/entities/asset/model/cardActions";
import { isStarred } from "@/entities/asset/model/starPatch";
import { resolveCommand } from "@/shared/commands/command";
import { useCopyFeedback } from "@/shared/hooks/useCopyFeedback";
import { useRovingToolbar } from "@/shared/hooks/useRovingToolbar";
import { classNames } from "@/shared/lib/classNames";
import type { GalleryCardAction, GalleryItem } from "@/shared/types";
import { Icon } from "@/shared/ui/Icon";
import { Tooltip } from "@/shared/ui/Tooltip";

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
  const copied = copyState === "copied";
  const commandContext = {
    item,
    enabledActions: cardActions,
    selectionMode,
    copied,
    copiedLabel: copyLabel,
    onOpen,
    onCopyCaption: (text: string) => {
      void copyText(text).then((succeeded) => {
        if (!succeeded) onCopyCaptionFailed?.();
      });
    },
    onAction,
  };

  const actions = CARD_ACTION_COMMANDS.flatMap((command) => {
    const resolved = resolveCommand(command, commandContext);
    if (!resolved) return [];
    return [
      {
        action: command.action,
        resolved,
        copied: command.action === "copy_caption" && copied,
        pressed: command.action === "star" ? isStarred(item) : undefined,
      },
    ];
  });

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
        aria-label={`Actions for ${item.file.name}`}
        onKeyDown={toolbar.onKeyDown}
      >
        {actions.map(({ action, resolved, copied: isCopied, pressed }, index) => (
          <Tooltip key={action} content={resolved.label} placement="top">
            <button
              {...toolbar.buttonProps(index)}
              type="button"
              className={classNames(
                "card-actions__button",
                resolved.danger && "card-actions__button--danger",
                isCopied && "card-actions__button--copied",
                pressed && "card-actions__button--pressed",
              )}
              aria-label={resolved.label}
              aria-pressed={pressed}
              onClick={resolved.run}
            >
              <Icon icon={resolved.icon} />
            </button>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
