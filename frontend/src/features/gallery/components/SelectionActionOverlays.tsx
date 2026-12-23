import type { MediaTransferMode } from "@/features/gallery/api/media";
import type { MediaTransferPrompt } from "@/features/gallery/hooks/useMediaTransfer";
import { pathBaseName } from "@/features/gallery/lib/mediaActionMessages";
import { FileImportOverwriteDialog } from "@/features/folder/components/FileImportOverwriteDialog";
import { DeleteFilesDialog } from "@/features/gallery/components/DeleteFilesDialog";
import { TransferMediaDialog } from "@/features/gallery/components/TransferMediaDialog";

export interface SelectionActionOverlaysProps {
  currentFolder: string | undefined;
  selectedCount: number;
  /** The one file a card's own Move or Copy names; null for the selection. */
  transferPath: string | null;
  transferPicker: MediaTransferMode | null;
  overwritePrompt: MediaTransferPrompt | null;
  transferring: MediaTransferMode | null;
  deleteConfirmOpen: boolean;
  /** The selection, or the one file a card's own Delete names. */
  deletePaths: ReadonlySet<string>;
  deleting: boolean;
  onCloseTransferPicker: () => void;
  onSelectDestination: (mode: MediaTransferMode, destination: string) => void;
  onConfirmOverwrite: (overwrite: boolean) => void;
  onCloseOverwritePrompt: () => void;
  onConfirmDelete: () => Promise<void>;
  onCancelDelete: () => void;
}

export function SelectionActionOverlays({
  currentFolder,
  selectedCount,
  transferPath,
  transferPicker,
  overwritePrompt,
  transferring,
  deleteConfirmOpen,
  deletePaths,
  deleting,
  onCloseTransferPicker,
  onSelectDestination,
  onConfirmOverwrite,
  onCloseOverwritePrompt,
  onConfirmDelete,
  onCancelDelete,
}: SelectionActionOverlaysProps) {
  const deleted = Array.from(deletePaths);

  return (
    <>
      {transferPicker && currentFolder && (
        <TransferMediaDialog
          mode={transferPicker}
          currentFolder={currentFolder}
          count={transferPath ? 1 : selectedCount}
          fileName={transferPath ? pathBaseName(transferPath) : undefined}
          busy={transferring !== null}
          onClose={onCloseTransferPicker}
          onSelectDestination={onSelectDestination}
        />
      )}

      {overwritePrompt && (
        <FileImportOverwriteDialog
          conflicts={overwritePrompt.conflicts}
          busy={transferring !== null}
          descriptionSuffix={
            overwritePrompt.mode === "move"
              ? "Choose whether to replace them or move only new files."
              : "Choose whether to replace them or copy only new files."
          }
          onReplaceExisting={() => onConfirmOverwrite(true)}
          onCopyNewOnly={() => onConfirmOverwrite(false)}
          onCancel={onCloseOverwritePrompt}
        />
      )}

      {deleteConfirmOpen && (
        <DeleteFilesDialog
          paths={deleted}
          fileName={deleted.length === 1 ? pathBaseName(deleted[0]) : undefined}
          busy={deleting}
          onConfirm={() => void onConfirmDelete()}
          onCancel={onCancelDelete}
        />
      )}
    </>
  );
}
