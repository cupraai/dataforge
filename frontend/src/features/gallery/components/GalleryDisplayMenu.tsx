import {
  PICTURE_SIZE_DEFAULT,
  PICTURE_SIZE_MAX,
  PICTURE_SIZE_MIN,
} from "@/features/gallery/hooks/usePictureSize";
import { CARD_BADGE_MODES } from "@/features/gallery/lib/cardOptions";
import { DISPLAY_MODE_OPTIONS } from "@/features/gallery/lib/displayMode";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconCheck, iconEye } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { DURATION_INSTANT_MS } from "@/shared/lib/motion";
import { ariaKeyShortcuts, SHORTCUTS, type ShortcutDefinition } from "@/shared/lib/shortcuts";
import type { CardBadgeMode, GalleryDisplayMode } from "@/shared/types";
import { AnchoredLayer } from "@/shared/ui/AnchoredLayer";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";
import { Slider } from "@/shared/ui/Slider";

const BADGE_LABELS: Record<CardBadgeMode, { label: string; shortcut: ShortcutDefinition }> = {
  full: { label: "Labels on the picture", shortcut: SHORTCUTS.badgesFull },
  compact: { label: "Symbols by the name", shortcut: SHORTCUTS.badgesCompact },
  hidden: { label: "Hidden", shortcut: SHORTCUTS.badgesHidden },
};

interface GalleryDisplayMenuProps {
  value: GalleryDisplayMode;
  onChange: (value: GalleryDisplayMode) => void;
  badges?: CardBadgeMode;
  onBadgesChange?: (value: CardBadgeMode) => void;
  pictureSize?: number;
  onPictureSizeChange?: (value: number) => void;
}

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
  const chooseMode = (mode: GalleryDisplayMode) => {
    if (mode !== value) onChange(mode);
  };
  const chooseBadges = (mode: CardBadgeMode) => {
    if (onBadgesChange && mode !== badges) onBadgesChange(mode);
  };

  useGlobalShortcut(SHORTCUTS.displayLarge, () => chooseMode("large"));
  useGlobalShortcut(SHORTCUTS.displaySmall, () => chooseMode("small"));
  useGlobalShortcut(SHORTCUTS.displayList, () => chooseMode("list"));

  useGlobalShortcut(SHORTCUTS.badgesFull, () => chooseBadges("full"), {
    enabled: Boolean(onBadgesChange),
  });
  useGlobalShortcut(SHORTCUTS.badgesCompact, () => chooseBadges("compact"), {
    enabled: Boolean(onBadgesChange),
  });
  useGlobalShortcut(SHORTCUTS.badgesHidden, () => chooseBadges("hidden"), {
    enabled: Boolean(onBadgesChange),
  });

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
        exitDuration={DURATION_INSTANT_MS}
        id={menuId}
        role="dialog"
        label="Display"
        placement="bottom-end"
        className="display-menu"
      >
        <div className="display-menu__list" role="menu" aria-label="Display options">
          <div className="display-menu__group" role="group" aria-label="View">
            <span className="display-menu__title">View</span>
            {DISPLAY_MODE_OPTIONS.map((option) => {
              const checked = option.value === value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={checked}
                  aria-keyshortcuts={ariaKeyShortcuts(SHORTCUTS[option.shortcut])}
                  className={classNames("display-menu__item", checked && "display-menu__item--on")}
                  onClick={() => chooseMode(option.value)}
                >
                  <span className="display-menu__check" aria-hidden="true">
                    {checked && <Icon icon={iconCheck} />}
                  </span>
                  <span className="display-menu__label">{option.label}</span>
                  <ShortcutKeys shortcut={SHORTCUTS[option.shortcut]} />
                </button>
              );
            })}
          </div>

          {badges && onBadgesChange && (
            <>
              <div className="display-menu__separator" role="separator" />
              <div className="display-menu__group" role="group" aria-label="Card badges">
                <span className="display-menu__title">Card badges</span>
                {CARD_BADGE_MODES.map((mode) => {
                  const option = BADGE_LABELS[mode];
                  const checked = mode === badges;
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="menuitemradio"
                      aria-checked={checked}
                      aria-keyshortcuts={ariaKeyShortcuts(option.shortcut)}
                      className={classNames(
                        "display-menu__item",
                        checked && "display-menu__item--on",
                      )}
                      onClick={() => chooseBadges(mode)}
                    >
                      <span className="display-menu__check" aria-hidden="true">
                        {checked && <Icon icon={iconCheck} />}
                      </span>
                      <span className="display-menu__label">{option.label}</span>
                      <ShortcutKeys shortcut={option.shortcut} />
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
