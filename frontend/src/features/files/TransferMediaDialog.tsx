import { useCallback, useState } from "react";
import { FolderPicker } from "@/features/files/FolderPicker";
import type { MediaTransferMode } from "@/entities/asset/api/media";
import { iconCopy, iconFolderInput, iconFolderOpen } from "@/shared/icons";
import { folderLeafName, folderPathsEqual } from "@/shared/lib/folderPath";
import { formatCount } from "@/shared/lib/format";
import { Dialog, DialogActions } from "@/shared/ui/Dialog";
import { Icon } from "@/shared/ui/Icon";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { Tooltip } from "@/shared/ui/Tooltip";

interface TransferMediaDialogProps {
  mode: MediaTransferMode;
  currentFolder: string;
  count: number;
  /** Names the one file the dialog is about. */
  fileName?: string;
  busy?: boolean;
  onClose: () => void;
  onSelectDestination: (mode: MediaTransferMode, path: string) => void;
}

const MODE_COPY: Record<MediaTransferMode, { verb: string; confirm: string; busy: string }> = {
  copy: { verb: "Copy", confirm: "Copy here", busy: "Copying..." },
  move: { verb: "Move", confirm: "Move here", busy: "Moving..." },
};

const MODE_OPTIONS: readonly SegmentOption<MediaTransferMode>[] = [
  { value: "copy", label: MODE_COPY.copy.verb, icon: iconCopy },
  { value: "move", label: MODE_COPY.move.verb, icon: iconFolderInput },
];

/** Moves or copies files by browsing into the destination folder. */
export function TransferMediaDialog({
  mode: openedMode,
  currentFolder,
  count,
  fileName,
  busy = false,
  onClose,
  onSelectDestination,
}: TransferMediaDialogProps) {
  const [mode, setMode] = useState(openedMode);
  const [location, setLocation] = useState(currentFolder);
  const [locationError, setLocationError] = useState(false);
  const copy = MODE_COPY[mode];

  const handleLocationChange = useCallback((nextPath: string) => {
    setLocation(nextPath);
    setLocationError(false);
  }, []);

  const isCurrent = folderPathsEqual(location, currentFolder);
  const canConfirm = !isCurrent && !locationError;
  const sourceName = folderLeafName(currentFolder) || currentFolder;
  const destinationName = folderLeafName(location) || location;

  const confirm = () => {
    if (!busy && canConfirm) onSelectDestination(mode, location);
  };

  return (
    <Dialog
      title={`${copy.verb} ${formatCount(count)} ${count === 1 ? "file" : "files"}`}
      subtitle={fileName}
      panelClassName="transfer-dialog"
      confirmDisabled={!canConfirm}
      busy={busy}
      onConfirm={confirm}
      onClose={onClose}
      footer={
        <>
          <span className="dialog__footnote transfer-dialog__destination" aria-live="polite">
            {isCurrent ? (
              <span className="transfer-dialog__status">
                {count === 1 ? "Already in " : "Files are already in "}
                <strong>{sourceName}</strong>
              </span>
            ) : locationError ? (
              <span className="transfer-dialog__status">Folder cannot be opened</span>
            ) : (
              <Tooltip content={location} placement="top">
                <span className="transfer-dialog__target">
                  <Icon icon={iconFolderOpen} className="transfer-dialog__target-icon" />
                  <span className="transfer-dialog__target-text">
                    {copy.verb} to <strong>{destinationName}</strong>
                  </span>
                </span>
              </Tooltip>
            )}
          </span>
          <DialogActions confirmLabel={copy.confirm} busyLabel={copy.busy} onCancel={onClose} />
        </>
      }
    >
      <div className="dialog__stack">
        <SegmentedControl
          label="Action"
          value={mode}
          options={MODE_OPTIONS}
          stretch
          disabled={busy}
          onChange={setMode}
        />
        <FolderPicker
          currentFolder={currentFolder}
          location={location}
          fileCount={count}
          disabled={busy}
          onLocationChange={handleLocationChange}
          onErrorChange={setLocationError}
        />
      </div>
    </Dialog>
  );
}
