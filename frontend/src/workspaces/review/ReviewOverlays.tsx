import type { ComponentProps } from "react";
import type { CandidateReviewEntry } from "@/entities/asset/model/candidateReview";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { ComfyWorkflowDialog } from "@/features/comfy-workflow/ComfyWorkflowDialog";
import { DeleteFilesDialog } from "@/features/files/DeleteFilesDialog";
import { trashName } from "@/shared/lib/platform";
import type { DuplicateGroup, GalleryItem } from "@/shared/types";
import { ConfirmDialog } from "@/shared/ui/ConfirmDialog";
import { DiscardChangesDialog } from "@/shared/ui/DiscardChangesDialog";
import { pluralize } from "./reviewHelpers";
import type { ActiveConfirm } from "./reviewQueueMeta";

interface ReviewOverlaysProps {
  comfyWorkflowTarget: GalleryItem | null;
  onCloseComfyWorkflow: () => void;
  onGenerateFromWorkflow: ((workflow: EmbeddedGenerateWorkflow) => void) | undefined;
  confirm: ActiveConfirm;
  busy: boolean;
  onCancelConfirm: () => void;
  onConfirmDuplicatePermanent: (
    group: DuplicateGroup,
    keepPath: string,
    discard: GalleryItem[],
  ) => void;
  onConfirmQualityDelete: (item: GalleryItem) => void;
  onConfirmCandidateDiscardEdit: (entry: CandidateReviewEntry) => void;
  discardPromptProps: ComponentProps<typeof DiscardChangesDialog> | null;
}

export function ReviewOverlays({
  comfyWorkflowTarget,
  onCloseComfyWorkflow,
  onGenerateFromWorkflow,
  confirm,
  busy,
  onCancelConfirm,
  onConfirmDuplicatePermanent,
  onConfirmQualityDelete,
  onConfirmCandidateDiscardEdit,
  discardPromptProps,
}: ReviewOverlaysProps) {
  return (
    <>
      {comfyWorkflowTarget && (
        <ComfyWorkflowDialog
          mediaPath={comfyWorkflowTarget.file.path}
          mediaName={comfyWorkflowTarget.file.name}
          onGenerate={onGenerateFromWorkflow}
          onClose={onCloseComfyWorkflow}
        />
      )}

      {confirm?.kind === "duplicate-permanent" && (
        <ConfirmDialog
          title={`Delete ${pluralize(confirm.discard.length, "file")}?`}
          description={`${confirm.discard.map((member) => member.file.name).join(", ")} will be deleted permanently. This drive has no ${trashName()}, so it cannot be undone. ${
            confirm.group.members.find((member) => member.file.path === confirm.keepPath)?.file
              .name ?? "The kept file"
          } is kept.`}
          confirmLabel="Delete permanently"
          confirmVariant="danger"
          busy={busy}
          onConfirm={() =>
            onConfirmDuplicatePermanent(confirm.group, confirm.keepPath, confirm.discard)
          }
          onCancel={onCancelConfirm}
        />
      )}

      {confirm?.kind === "quality-delete" && (
        <DeleteFilesDialog
          paths={[confirm.item.file.path]}
          fileName={confirm.item.file.name}
          busy={busy}
          onConfirm={() => onConfirmQualityDelete(confirm.item)}
          onCancel={onCancelConfirm}
        />
      )}

      {confirm?.kind === "candidate-discard-edit" && (
        <ConfirmDialog
          title="Discard the edit and accept?"
          description={
            <>
              <strong>{confirm.entry.name}</strong> has an edit that has not been reverted. The
              editors render every change from the file kept beside it, so accepting would have your
              next edit start from the pixels this candidate replaced.
              <br />
              <br />
              Accepting discards that record and makes the candidate the new original. The edit
              itself cannot be re-applied afterwards.
            </>
          }
          confirmLabel="Discard edit and accept"
          confirmVariant="danger"
          busy={busy}
          onConfirm={() => onConfirmCandidateDiscardEdit(confirm.entry)}
          onCancel={onCancelConfirm}
        />
      )}

      {discardPromptProps && <DiscardChangesDialog {...discardPromptProps} />}
    </>
  );
}
