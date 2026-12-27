import { useState } from "react";
import { FolderPicker } from "@/features/folder/components/FolderPicker";
import type { MediaTransferMode } from "@/features/gallery/api/media";
import { formatCount } from "@/shared/lib/format";
import { DialogActions } from "@/shared/ui/Dialog";
import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";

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

const MODE_OPTIONS: { value: MediaTransferMode; label: string }[] = [
  { value: "copy", label: MODE_COPY.copy.verb },
  { value: "move", label: MODE_COPY.move.verb },
];

/** Moves or copies files to a folder picked from a list. */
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
  const [destination, setDestination] = useState<string | null>(null);
  const copy = MODE_COPY[mode];

  const confirm = () => {
    if (!busy && destination !== null) onSelectDestination(mode, destination);
  };

  return (
    <GuardedDialog
      title={`${copy.verb} ${formatCount(count)} ${count === 1 ? "file" : "files"}`}
      subtitle={fileName}
      confirmDisabled={destination === null}
      unsavedChanges={destination !== null}
      busy={busy}
      onConfirm={confirm}
      onClose={onClose}
      footer={
        <DialogActions confirmLabel={copy.confirm} busyLabel={copy.busy} onCancel={onClose} />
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
          value={destination}
          disabled={busy}
          onChange={setDestination}
          onSubmit={confirm}
        />
      </div>
    </GuardedDialog>
  );
}
