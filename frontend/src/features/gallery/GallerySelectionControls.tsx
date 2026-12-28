import { useMemo } from "react";
import type { MediaTransferMode } from "@/entities/asset/api/media";
import {
  useSelectedPaths,
  useSelectionMode,
  useSelectionStore,
} from "@/entities/asset/selectionStore";
import type { AutomationActions } from "@/entities/operation/automationActions";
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

/** Batch file operations the gallery selection bar and cards trigger; overlays live above. */
export interface GallerySelectionBatchActions {
  busy: boolean;
  deleting: boolean;
  transferring: MediaTransferMode | null;
  canAct: boolean;
  openDeleteConfirm: () => void;
  openDeleteConfirmFor: (path: string) => void;
  notifyCopyCaptionFailed: () => void;
  startTransfer: (mode: MediaTransferMode) => void;
  startTransferFor: (path: string, mode: MediaTransferMode) => void;
}

interface GallerySelectionControlsProps {
  /** Paths of the files currently visible in the gallery. */
  visiblePaths: readonly string[];
  actions: GallerySelectionBatchActions;
  /** Every visible selected file is starred, so the selection's button unstars. */
  selectionStarred?: boolean;
  onStarSelection?: () => void;
  /** Folder automation actions for the floating bar's Run job menu; omitted in Starred. */
  automation?: AutomationActions;
}

/** Floating selection bar at the bottom center of the Files gallery. */
export function GallerySelectionControls({
  visiblePaths,
  actions,
  selectionStarred = false,
  onStarSelection,
  automation,
}: GallerySelectionControlsProps) {
  const selectionMode = useSelectionMode();
  const selectedPaths = useSelectedPaths();
  const selectAll = useSelectionStore((state) => state.selectAll);
  const invert = useSelectionStore((state) => state.invert);
  const clearSelectedPaths = useSelectionStore((state) => state.clear);

  const totalCount = visiblePaths.length;
  const visibleSelectedCount = useMemo(() => {
    let count = 0;
    for (const path of visiblePaths) {
      if (selectedPaths.has(path)) count += 1;
    }
    return count;
  }, [selectedPaths, visiblePaths]);

  const { busy, deleting, transferring, openDeleteConfirm, startTransfer } = actions;

  const commandContext = useMemo<SelectionCommandContext>(
    () => ({
      hasFolder: true,
      selectionMode,
      selectedCount: visibleSelectedCount,
      visibleCount: totalCount,
      busy,
      onSelectAll: () => selectAll(visiblePaths),
      onInvertSelection: () => invert(visiblePaths),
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
      invert,
      onStarSelection,
      openDeleteConfirm,
      selectAll,
      selectionMode,
      selectionStarred,
      startTransfer,
      totalCount,
      visiblePaths,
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
