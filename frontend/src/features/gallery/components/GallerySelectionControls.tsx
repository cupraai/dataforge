import { Button } from "@/shared/ui/Button";
import { useGallerySelectionContext } from "@/features/gallery/context/GallerySelectionContext";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import { iconCopyPlus, iconFolderInput, iconStar, iconTrash2 } from "@/shared/icons";
import { ariaKeyShortcuts, SHORTCUTS } from "@/shared/lib/shortcuts";
import { IconButton } from "@/shared/ui/IconButton";

interface GallerySelectionControlsProps {
  totalCount: number;
}

export function GallerySelectionControls({ totalCount }: GallerySelectionControlsProps) {
  const {
    selectionMode,
    visibleSelectedCount,
    enterSelectionMode,
    exitSelectionMode,
    selectAllPaths,
    invertSelectedPaths,
    clearSelectedPaths,
    selectionStarred = false,
    onStarSelection,
    actions,
  } = useGallerySelectionContext();

  const { busy, deleting, transferring, openDeleteConfirm, startTransfer } = actions;

  // Escape empties a selection first, and only leaves the mode once there is nothing left to lose.
  useGlobalShortcut(
    SHORTCUTS.clearSelection,
    (event) => {
      if (event.target instanceof Element && event.target.closest(".gallery-item-dialog"))
        return false;
      if (visibleSelectedCount > 0) clearSelectedPaths();
      else exitSelectionMode();
    },
    { enabled: selectionMode, inEditable: true },
  );

  useGlobalShortcut(SHORTCUTS.selectAll, () => {
    if (!busy) selectAllPaths();
  });

  // Backspace for Mac keyboards; the confirm refuses while busy or empty.
  useGlobalShortcut(
    SHORTCUTS.deleteSelection,
    (event) => {
      if (event.target instanceof Element && event.target.closest(".gallery-item-dialog")) {
        return false;
      }
      openDeleteConfirm();
    },
    { enabled: selectionMode },
  );

  if (!selectionMode) {
    return (
      <div className="gallery-controls">
        <Button
          onClick={enterSelectionMode}
          aria-keyshortcuts={ariaKeyShortcuts(SHORTCUTS.selectAll)}
          size="xs"
        >
          Select
        </Button>
      </div>
    );
  }

  return (
    <div className="gallery-controls">
      <Button
        variant="primary"
        onClick={exitSelectionMode}
        disabled={busy}
        aria-label="Exit selection mode"
        size="xs"
      >
        Done
      </Button>
      <Button
        onClick={selectAllPaths}
        disabled={busy || visibleSelectedCount === totalCount}
        aria-keyshortcuts={ariaKeyShortcuts(SHORTCUTS.selectAll)}
        size="xs"
      >
        All
      </Button>
      <Button onClick={invertSelectedPaths} disabled={busy || totalCount === 0} size="xs">
        Invert
      </Button>
      <Button onClick={clearSelectedPaths} disabled={busy || visibleSelectedCount === 0} size="xs">
        None
      </Button>
      {onStarSelection && (
        <IconButton
          icon={iconStar}
          label={selectionStarred ? "Unstar selected files" : "Star selected files"}
          pressed={selectionStarred}
          onClick={onStarSelection}
          disabled={visibleSelectedCount === 0 || busy}
          size="xs"
        />
      )}
      <IconButton
        icon={iconCopyPlus}
        label="Copy selected files"
        busy={transferring === "copy"}
        onClick={() => startTransfer("copy")}
        disabled={visibleSelectedCount === 0 || busy}
        size="xs"
      />
      <IconButton
        icon={iconFolderInput}
        label="Move selected files"
        busy={transferring === "move"}
        onClick={() => startTransfer("move")}
        disabled={visibleSelectedCount === 0 || busy}
        size="xs"
      />
      <IconButton
        icon={iconTrash2}
        label="Delete selected files"
        shortcut={SHORTCUTS.deleteSelection}
        tone="danger"
        busy={deleting}
        onClick={openDeleteConfirm}
        disabled={visibleSelectedCount === 0 || busy}
        size="xs"
      />
    </div>
  );
}
