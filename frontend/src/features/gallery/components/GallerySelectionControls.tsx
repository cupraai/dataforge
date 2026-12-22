import { ToolsMenuItems } from "@/app/components/WorkspaceActions";
import type { AutomationActions } from "@/features/automation/lib/automationActions";
import { useGallerySelectionContext } from "@/features/gallery/context/GallerySelectionContext";
import { useGlobalShortcut } from "@/shared/hooks/useGlobalShortcut";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconCopyPlus,
  iconFolderInput,
  iconPlay,
  iconStar,
  iconTrash2,
  iconX,
} from "@/shared/icons";
import { formatCount } from "@/shared/lib/format";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu } from "@/shared/ui/Menu";

interface GallerySelectionControlsProps {
  totalCount: number;
  /** Folder automation actions for the floating bar's Run job menu; omitted in Starred. */
  automation?: AutomationActions;
}

/** Floating selection bar at the bottom center of the Files gallery. */
export function GallerySelectionControls({
  totalCount,
  automation,
}: GallerySelectionControlsProps) {
  const {
    selectionMode,
    selectedPaths,
    visibleSelectedCount,
    exitSelectionMode,
    selectAllPaths,
    invertSelectedPaths,
    clearSelectedPaths,
    selectionStarred = false,
    onStarSelection,
    actions,
  } = useGallerySelectionContext();

  const { busy, deleting, transferring, openDeleteConfirm, startTransfer } = actions;
  const jobsMenu = usePopupMenu();

  // Escape empties a selection first, and only leaves the mode once there is nothing left to lose.
  useGlobalShortcut(
    SHORTCUTS.clearSelection,
    (event) => {
      if (event.target instanceof Element && event.target.closest(".gallery-item-dialog")) {
        return false;
      }
      if (visibleSelectedCount > 0) clearSelectedPaths();
      else exitSelectionMode();
    },
    { enabled: selectionMode, inEditable: true },
  );

  useGlobalShortcut(SHORTCUTS.selectAll, () => {
    if (!busy && totalCount > 0) selectAllPaths();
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

  const totalSelected = selectedPaths.size;
  const hiddenCount = Math.max(0, totalSelected - visibleSelectedCount);
  if (!selectionMode && totalSelected === 0) return null;

  const allSelected = totalCount > 0 && visibleSelectedCount === totalCount;

  return (
    <div className="selection-bar" role="toolbar" aria-label="Selection">
      <b className="selection-bar__count">{formatCount(visibleSelectedCount)}</b>
      <span className="selection-bar__label">selected</span>
      {hiddenCount > 0 && (
        <span className="selection-bar__hidden">{formatCount(hiddenCount)} hidden by filters</span>
      )}

      <Button
        variant="text"
        size="xs"
        shortcut={SHORTCUTS.selectAll}
        onClick={allSelected ? clearSelectedPaths : selectAllPaths}
        disabled={busy || totalCount === 0}
      >
        {allSelected ? "None" : "All"}
      </Button>
      <Button
        variant="text"
        size="xs"
        onClick={invertSelectedPaths}
        disabled={busy || totalCount === 0}
      >
        Invert
      </Button>

      <span className="selection-bar__vr" aria-hidden="true" />

      {onStarSelection && (
        <IconButton
          icon={iconStar}
          label={selectionStarred ? "Unstar selected files" : "Star selected files"}
          variant="ghost"
          pressed={selectionStarred}
          onClick={onStarSelection}
          disabled={visibleSelectedCount === 0 || busy}
        />
      )}
      <IconButton
        icon={iconCopyPlus}
        label="Copy selected files"
        variant="ghost"
        busy={transferring === "copy"}
        onClick={() => startTransfer("copy")}
        disabled={visibleSelectedCount === 0 || busy}
      />
      <IconButton
        icon={iconFolderInput}
        label="Move selected files"
        variant="ghost"
        busy={transferring === "move"}
        onClick={() => startTransfer("move")}
        disabled={visibleSelectedCount === 0 || busy}
      />
      <IconButton
        icon={iconTrash2}
        label="Delete selected files"
        shortcut={SHORTCUTS.deleteSelection}
        variant="ghost"
        tone="danger"
        busy={deleting}
        onClick={openDeleteConfirm}
        disabled={visibleSelectedCount === 0 || busy}
      />

      {automation && (
        <div ref={jobsMenu.rootRef} className="selection-bar__run">
          <Button
            variant="primary"
            icon={iconPlay}
            disabled={visibleSelectedCount === 0 || busy}
            {...jobsMenu.triggerProps}
          >
            Run job
          </Button>
          <Menu menu={jobsMenu} label="Tools" placement="top-end" className="workspace-tools">
            <ToolsMenuItems
              panel={automation}
              onPick={() => {
                jobsMenu.rootRef.current?.querySelector("button")?.focus();
                jobsMenu.close();
              }}
            />
          </Menu>
        </div>
      )}

      <IconButton
        icon={iconX}
        label="Exit selection mode"
        tooltip="Clear selection"
        shortcut={SHORTCUTS.clearSelection}
        variant="ghost"
        onClick={exitSelectionMode}
        disabled={busy}
      />
    </div>
  );
}
