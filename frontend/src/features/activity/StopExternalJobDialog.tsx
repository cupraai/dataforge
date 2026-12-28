import { EXTERNAL_TRAINER_LABELS } from "@/entities/operation/externalJobs";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import type { ExternalJob } from "@/shared/types";

interface StopExternalJobDialogProps {
  job: ExternalJob;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Asked before stopping an external AI-Toolkit or Fizgig training run. */
export function StopExternalJobDialog({ job, onConfirm, onCancel }: StopExternalJobDialogProps) {
  const trainer = EXTERNAL_TRAINER_LABELS[job.provider];
  const queued = job.status === "queued";
  const savesCheckpoint = !queued && job.stop_saves_checkpoint;

  return (
    <ConfirmDialog
      title={`Stop ${trainer} training?`}
      description={
        queued
          ? `"${job.name}" is waiting in the ${trainer} queue. Stopping it removes it from the queue.`
          : savesCheckpoint
            ? `"${job.name}" stops after saving a checkpoint.`
            : `"${job.name}" stops without saving a new checkpoint. Progress since the last save will be lost.`
      }
      confirmLabel={savesCheckpoint ? "Stop and save" : "Stop job"}
      cancelLabel={queued ? "Keep queued" : "Keep running"}
      confirmVariant={queued || savesCheckpoint ? "warning" : "danger"}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
