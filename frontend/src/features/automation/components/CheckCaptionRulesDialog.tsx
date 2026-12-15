import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { jobTypeIconFor, jobTypeLabelFor } from "@/features/jobs/lib/jobMeta";
import { InstructionFileSource } from "@/features/automation/components/InstructionFileSource";
import { instructionApplies } from "@/shared/api/folderInstructions";
import { CAPTION_RULES_FILENAME } from "@/shared/constants";
import { useFolderInstructions } from "@/shared/hooks/useFolderInstructions";
import { DialogActions } from "@/shared/ui/Dialog";
import { Button } from "@/shared/ui/Button";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";

interface CheckCaptionRulesDialogProps {
  scope: DialogScopeInfo;
  folderPath: string;
  busy?: boolean;
  /** Replaces the start label, as when the dialog edits a workflow step instead. */
  confirmLabel?: string;
  /** Opens Folder instructions over the dialog, which waits inert underneath. */
  onEditInstructions?: () => void;
  suspended?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function CheckCaptionRulesDialog({
  scope,
  folderPath,
  busy = false,
  confirmLabel,
  onEditInstructions,
  suspended = false,
  onConfirm,
  onCancel,
}: CheckCaptionRulesDialogProps) {
  const { state, instructions } = useFolderInstructions(folderPath);
  const rules = instructions?.caption_rules ?? null;
  const rulesApply = rules !== null && instructionApplies(rules);

  return (
    <GuardedDialog
      confirmDisabled={!rulesApply}
      scope={scope}
      icon={jobTypeIconFor("check_caption_rules")}
      title={jobTypeLabelFor("check_caption_rules")}
      description={
        <>
          Checks each caption against the folder's caption rules. Hits show up as caption issues,
          next to any findings from Verify captions.
        </>
      }
      panelClassName="check-caption-rules-dialog"
      busy={busy}
      suspended={suspended}
      onConfirm={rulesApply ? onConfirm : undefined}
      onClose={onCancel}
      footer={
        <>
          <DialogActions
            confirmLabel={confirmLabel ?? "Lint captions"}
            busyLabel="Starting..."
            onCancel={onCancel}
          />
        </>
      }
    >
      <div className="dialog-facts">
        <InstructionFileSource state={state} kind="caption_rules" />
      </div>
      {state.status === "error" && (
        <p className="dialog__error" role="alert">
          Could not load the caption rules. {state.message}
        </p>
      )}

      {rules?.state.status === "missing" && (
        <p className="field__hint check-caption-rules-dialog__missing">
          No <strong>{CAPTION_RULES_FILENAME}</strong> applies to this folder yet.{" "}
          {onEditInstructions && (
            <Button variant="text" size="xs" onClick={onEditInstructions}>
              Open Folder instructions
            </Button>
          )}
        </p>
      )}
    </GuardedDialog>
  );
}
