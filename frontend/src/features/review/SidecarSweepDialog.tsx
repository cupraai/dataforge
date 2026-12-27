import { TrashNote } from "@/features/folder/components/TrashNote";
import { SIDECAR_SWEEP_COPY } from "@/features/gallery/lib/sidecarSweep";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { trashName } from "@/shared/lib/platform";
import type { SidecarKind } from "@/shared/types";

export interface SidecarSweepDialogProps {
  pending: SidecarKind | null;
  count: number;
  folderPath?: string;
  folderLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function SidecarSweepDialog({
  pending,
  count,
  folderPath,
  folderLabel,
  busy,
  onConfirm,
  onCancel,
}: SidecarSweepDialogProps) {
  if (!pending) return null;

  const copy = SIDECAR_SWEEP_COPY[pending];

  return (
    <ConfirmDialog
      title={copy.title}
      description={
        <>
          {copy.description(count, folderLabel)}{" "}
          <TrashNote folders={[folderPath]}>Files are moved to the {trashName()}.</TrashNote>
        </>
      }
      confirmLabel={busy ? "Deleting..." : "Delete"}
      confirmVariant="danger"
      busy={busy}
      onConfirm={() => {
        onConfirm();
      }}
      onCancel={onCancel}
    />
  );
}
