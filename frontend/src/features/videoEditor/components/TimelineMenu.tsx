import { useContext, useState } from "react";
import { createPortal } from "react-dom";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconBlend,
  iconClipboardPaste,
  iconCloseGap,
  iconCopyPlus,
  iconFilm,
  iconFlag,
  iconLink,
  iconScissors,
  iconTrash2,
  iconType,
  iconUnlink,
} from "@/shared/icons";
import { SHORTCUTS, type ShortcutDefinition } from "@/shared/lib/shortcuts";
import { DialogHostContext } from "@/shared/ui/dialogHostContext";
import { Menu, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { ShortcutKeys } from "@/shared/ui/ShortcutKeys";
import type { TimelineCommands } from "./TimelineToolbar";

/** Commands only the right-click menu offers beside the toolbar's. */
export interface MenuCommands extends TimelineCommands {
  copy: (cut: boolean) => void;
  paste: () => void;
  /** Null while nothing copied can be pasted. */
  pasteSettings: (() => void) | null;
  /** Null when the clip has no neighbor to dissolve into, or already does. */
  dissolve: (() => void) | null;
  link: (() => void) | null;
  unlink: (() => void) | null;
  /** Null for a title, which has no file. */
  showInMedia: (() => void) | null;
  selectForward: () => void;
}

export interface MenuPlace {
  x: number;
  y: number;
  on: "clip" | "gap" | "empty";
}

/** What can be done where the timeline was right-clicked. */
export function TimelineMenu({
  place,
  commands,
  canPaste,
  onClose,
}: {
  place: MenuPlace | null;
  commands: MenuCommands;
  canPaste: boolean;
  onClose: () => void;
}) {
  const host = useContext(DialogHostContext);
  // Kept while the closing menu fades out.
  const [shown, setShown] = useState(place);
  if (place && place !== shown) setShown(place);
  const menu = usePopupMenu({ open: place !== null, onOpenChange: (open) => !open && onClose() });
  if (!shown) return null;

  const item = (
    icon: typeof iconFilm | undefined,
    label: string,
    action: (() => void) | null,
    shortcut?: ShortcutDefinition,
    tone?: "danger",
  ) => (
    <MenuItem
      icon={icon}
      label={label}
      tone={tone}
      disabled={!action}
      // One way to press it is enough here; the list of shortcuts has them all.
      trailing={shortcut && <ShortcutKeys shortcut={{ chords: shortcut.chords.slice(0, 1) }} />}
      onSelect={() => {
        onClose();
        action?.();
      }}
    />
  );
  return createPortal(
    <div
      ref={menu.rootRef}
      className="video-timeline__menu-anchor"
      style={{ left: shown.x, top: shown.y }}
    >
      <Menu
        key={`${shown.x},${shown.y}`}
        menu={menu}
        label={shown.on === "clip" ? "Clip" : "Timeline"}
        placement="bottom-start"
        className="video-editor__menu-wide"
      >
        {shown.on === "clip" ? (
          <>
            {item(iconScissors, "Split at the playhead", commands.split, SHORTCUTS.editorSplit)}
            {item(iconCopyPlus, "Duplicate", commands.duplicate, SHORTCUTS.editorDuplicate)}
            <MenuSeparator />
            {item(undefined, "Cut", () => commands.copy(true), SHORTCUTS.editorCut)}
            {item(undefined, "Copy", () => commands.copy(false), SHORTCUTS.editorCopy)}
            {item(
              iconClipboardPaste,
              "Paste settings...",
              commands.pasteSettings,
              SHORTCUTS.editorPasteAttributes,
            )}
            <MenuSeparator />
            {item(iconBlend, "Dissolve into the next clip", commands.dissolve)}
            {commands.unlink
              ? item(iconUnlink, "Unlink picture and sound", commands.unlink)
              : item(iconLink, "Link picture and sound", commands.link)}
            {commands.showInMedia && item(iconFilm, "Show in Media", commands.showInMedia)}
            <MenuSeparator />
            {item(
              iconCloseGap,
              "Delete and close the gap",
              commands.closeGap,
              SHORTCUTS.editorCloseGap,
            )}
            {item(iconTrash2, "Delete", commands.remove, SHORTCUTS.editorDelete, "danger")}
          </>
        ) : (
          <>
            {item(undefined, "Paste here", canPaste ? commands.paste : null, SHORTCUTS.editorPaste)}
            {item(
              iconCloseGap,
              "Close this gap",
              shown.on === "gap" ? commands.closeGap : null,
              SHORTCUTS.editorCloseGap,
            )}
            <MenuSeparator />
            {item(iconType, "Title", commands.addTitle)}
            {item(iconFlag, "Marker", commands.addMarker, SHORTCUTS.editorAddMarker)}
            <MenuSeparator />
            {item(
              undefined,
              "Select everything from here on",
              commands.selectForward,
              SHORTCUTS.editorSelectForward,
            )}
          </>
        )}
      </Menu>
    </div>,
    host?.current ?? document.body,
  );
}
