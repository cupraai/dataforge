import { useMemo } from "react";
import {
  CARD_BADGE_COMMANDS,
  DISPLAY_MODE_COMMANDS,
  type ViewCommandContext,
} from "@/features/gallery/galleryCommands";
import {
  PICTURE_SIZE_DEFAULT,
  PICTURE_SIZE_MAX,
  PICTURE_SIZE_MIN,
} from "@/features/gallery/hooks/usePictureSize";
import { resolveCommand } from "@/shared/commands/command";
import { useCommandShortcuts } from "@/shared/commands/useCommandShortcuts";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconCheck, iconEye } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { DURATION_QUICK_MS } from "@/shared/lib/motion";
import { ariaKeyShortcuts, SHORTCUTS } from "@/shared/lib/shortcuts";
import type { CardBadgeMode, GalleryDisplayMode } from "@/shared/types";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";
import { Slider } from "@/shared/ui/Slider";

interface GalleryDisplayMenuProps {
  value: GalleryDisplayMode;
  onChange: (value: GalleryDisplayMode) => void;
  badges?: CardBadgeMode;
  onBadgesChange?: (value: CardBadgeMode) => void;
  pictureSize?: number;
  onPictureSizeChange?: (value: number) => void;
}

const noop = () => {};

/** Everything about how files look, in one place. View and size also sit in the bar while wide. */
export function GalleryDisplayMenu({
  value,
  onChange,
  badges,
  onBadgesChange,
  pictureSize = PICTURE_SIZE_DEFAULT,
  onPictureSizeChange,
}: GalleryDisplayMenuProps) {
  const menu = usePopupMenu();
  const { open, rootRef, panelRef, menuId, triggerProps } = menu;

  const commandContext = useMemo<ViewCommandContext>(
    () => ({
      hasGallery: true,
      displayMode: value,
      onDisplayModeChange: onChange,
      cardBadges: badges,
      onCardBadgesChange: onBadgesChange,
      onToggleSidebar: noop,
    }),
    [badges, onBadgesChange, onChange, value],
  );

  const displayCommands = useMemo(
    () =>
      DISPLAY_MODE_COMMANDS.flatMap((command) => {
        const resolved = resolveCommand(command, commandContext);
        return resolved ? [{ command, resolved }] : [];
      }),
    [commandContext],
  );

  const badgeCommands = useMemo(
    () =>
      CARD_BADGE_COMMANDS.flatMap((command) => {
        const resolved = resolveCommand(command, commandContext);
        return resolved ? [{ command, resolved }] : [];
      }),
    [commandContext],
  );

  const localShortcutCommands = useMemo(
    () => [
      ...displayCommands.map((entry) => entry.resolved),
      ...badgeCommands.map((entry) => entry.resolved),
    ],
    [badgeCommands, displayCommands],
  );

  useCommandShortcuts(localShortcutCommands, { scope: "local" });

  return (
    <div ref={rootRef} className="gallery-display-menu">
      <IconButton
        icon={iconEye}
        label="Display"
        variant="ghost"
        {...triggerProps}
        aria-haspopup="dialog"
      />

      <AnchoredLayer
        anchorRef={rootRef}
        floatingRef={panelRef}
        open={open}
        exitDuration={DURATION_QUICK_MS}
        id={menuId}
        role="dialog"
        label="Display"
        placement="bottom-end"
        className="display-menu"
      >
        <div className="display-menu__list" role="menu" aria-label="Display options">
          <div className="display-menu__group" role="group" aria-label="View">
            <span className="display-menu__title">View</span>
            {displayCommands.map(({ command, resolved }) => {
              const checked = resolved.disabled;
              const shortcut = SHORTCUTS[command.shortcut];
              return (
                <button
                  key={command.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={checked}
                  aria-keyshortcuts={ariaKeyShortcuts(shortcut)}
                  className={classNames("display-menu__item", checked && "display-menu__item--on")}
                  onClick={resolved.run}
                >
                  <span className="display-menu__check" aria-hidden="true">
                    {checked && <Icon icon={iconCheck} />}
                  </span>
                  <span className="display-menu__label">{command.menuLabel}</span>
                  <ShortcutKeys shortcut={shortcut} />
                </button>
              );
            })}
          </div>

          {badges && badgeCommands.length > 0 && (
            <>
              <div className="display-menu__separator" role="separator" />
              <div className="display-menu__group" role="group" aria-label="Card badges">
                <span className="display-menu__title">Card badges</span>
                {badgeCommands.map(({ command, resolved }) => {
                  const checked = resolved.disabled;
                  const shortcut = SHORTCUTS[command.shortcut];
                  return (
                    <button
                      key={command.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={checked}
                      aria-keyshortcuts={ariaKeyShortcuts(shortcut)}
                      className={classNames(
                        "display-menu__item",
                        checked && "display-menu__item--on",
                      )}
                      onClick={resolved.run}
                    >
                      <span className="display-menu__check" aria-hidden="true">
                        {checked && <Icon icon={iconCheck} />}
                      </span>
                      <span className="display-menu__label">{command.menuLabel}</span>
                      <ShortcutKeys shortcut={shortcut} />
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {onPictureSizeChange && (
          <div
            className={classNames(
              "display-menu__size",
              value === "list" && "display-menu__size--off",
            )}
          >
            <div className="display-menu__size-head">
              <label htmlFor={`${menuId}-size`}>Picture size</label>
              <output>{pictureSize} px</output>
            </div>
            <Slider
              id={`${menuId}-size`}
              min={PICTURE_SIZE_MIN}
              max={PICTURE_SIZE_MAX}
              origin={PICTURE_SIZE_DEFAULT}
              value={pictureSize}
              disabled={value === "list"}
              aria-label="Picture size"
              aria-valuetext={`${pictureSize} px`}
              onChange={(event) => onPictureSizeChange(Number(event.currentTarget.value))}
              onDoubleClick={() => onPictureSizeChange(PICTURE_SIZE_DEFAULT)}
            />
          </div>
        )}
      </AnchoredLayer>
    </div>
  );
}
