import { useMemo } from "react";
import type { AutomationActions } from "@/entities/operation/automationActions";
import { useGallerySelectionContext } from "@/features/gallery/GallerySelectionContext";
import {
  CLEAR_SELECTION_COMMAND,
  DELETE_SELECTED_COMMAND,
  INVERT_SELECTION_COMMAND,
  SELECT_ALL_COMMAND,
  SELECTION_BAR_ACTION_COMMANDS,
  type SelectionCommandContext,
} from "@/features/gallery/galleryCommands";
import { resolveCommand, resolveCommands } from "@/shared/commands/command";
import { useCommandShortcuts } from "@/shared/commands/useCommandShortcuts";
import { iconPlay } from "@/shared/icons";
import { formatCount } from "@/shared/lib/format";
import { SHORTCUTS } from "@/shared/lib/shortcuts";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";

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
    selectAllPaths,
    invertSelectedPaths,
    clearSelectedPaths,
    selectionStarred = false,
    onStarSelection,
    actions,
  } = useGallerySelectionContext();

  const { busy, deleting, transferring, openDeleteConfirm, startTransfer } = actions;

  const commandContext = useMemo<SelectionCommandContext>(
    () => ({
      hasFolder: true,
      selectionMode,
      selectedCount: visibleSelectedCount,
      visibleCount: totalCount,
      busy,
      onSelectAll: selectAllPaths,
      onInvertSelection: invertSelectedPaths,
      onClearSelection: clearSelectedPaths,
      onMove: () => startTransfer("move"),
      onCopy: () => startTransfer("copy"),
      onDelete: openDeleteConfirm,
      selectionStarred,
      onStarSelection: onStarSelection ? () => onStarSelection() : undefined,
    }),
    [
      busy,
      clearSelectedPaths,
      invertSelectedPaths,
      onStarSelection,
      openDeleteConfirm,
      selectAllPaths,
      selectionMode,
      selectionStarred,
      startTransfer,
      totalCount,
      visibleSelectedCount,
    ],
  );

  const selectAllCommand = resolveCommand(SELECT_ALL_COMMAND, commandContext);
  const invertCommand = resolveCommand(INVERT_SELECTION_COMMAND, commandContext);
  const clearCommand = resolveCommand(CLEAR_SELECTION_COMMAND, commandContext);
  const deleteCommand = resolveCommand(DELETE_SELECTED_COMMAND, commandContext);
  const barActions = resolveCommands(SELECTION_BAR_ACTION_COMMANDS, commandContext);

  // Delete and Escape only claim keys while selection mode is active, never inside the inspector.
  const localShortcutCommands = useMemo(
    () => [
      ...(selectAllCommand ? [selectAllCommand] : []),
      ...(selectionMode && deleteCommand ? [deleteCommand] : []),
      ...(selectionMode && clearCommand ? [clearCommand] : []),
    ],
    [clearCommand, deleteCommand, selectAllCommand, selectionMode],
  );

  useCommandShortcuts(localShortcutCommands, {
    scope: "local",
    ignoreEvent: (event, command) =>
      command.shortcut !== "selectAll" &&
      event.target instanceof Element &&
      Boolean(event.target.closest(".gallery-item-dialog")),
  });

  const totalSelected = selectedPaths.size;
  const hiddenCount = Math.max(0, totalSelected - visibleSelectedCount);
  if (!selectionMode && totalSelected === 0) return null;

  const allSelected = totalCount > 0 && visibleSelectedCount === totalCount;
  const actionBusyFor = (id: string): boolean => {
    if (id === "cmd:copy-selected") return transferring === "copy";
    if (id === "cmd:move-selected") return transferring === "move";
    if (id === "cmd:delete-selected") return deleting;
    return false;
  };

  return (
    <div className="selection-bar" role="toolbar" aria-label="Selection">
      <b className="selection-bar__count">{formatCount(visibleSelectedCount)}</b>
      <span className="selection-bar__label">selected</span>
      {hiddenCount > 0 && (
        <span className="selection-bar__hidden">{formatCount(hiddenCount)} hidden by filters</span>
      )}

      <Button
        variant="text"
        size="sm"
        shortcut={SHORTCUTS.selectAll}
        onClick={allSelected ? clearCommand?.run : selectAllCommand?.run}
        disabled={busy || totalCount === 0}
      >
        {allSelected ? "None" : "All"}
      </Button>
      {invertCommand && (
        <Button
          variant="text"
          size="sm"
          onClick={invertCommand.run}
          disabled={invertCommand.disabled}
        >
          Invert
        </Button>
      )}

      <span className="selection-bar__vr" aria-hidden="true" />

      {barActions.map((action) => (
        <IconButton
          key={action.id}
          icon={action.icon}
          label={action.label}
          shortcut={action.shortcut ? SHORTCUTS[action.shortcut] : undefined}
          variant="ghost"
          tone={action.danger ? "danger" : undefined}
          pressed={action.id === "cmd:star-selected" ? selectionStarred : undefined}
          busy={actionBusyFor(action.id)}
          onClick={action.run}
          disabled={action.disabled}
        />
      ))}

      {automation && (
        <div className="selection-bar__run">
          <Button
            variant="primary"
            icon={iconPlay}
            disabled={visibleSelectedCount === 0 || busy}
            onClick={() => automation.onOpenJobSheet?.()}
          >
            Run job
          </Button>
        </div>
      )}

      {clearCommand && (
        <IconButton
          icon={clearCommand.icon}
          label={clearCommand.label}
          shortcut={clearCommand.shortcut ? SHORTCUTS[clearCommand.shortcut] : undefined}
          variant="ghost"
          onClick={clearCommand.run}
          disabled={clearCommand.disabled}
        />
      )}
    </div>
  );
}
