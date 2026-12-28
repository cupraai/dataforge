import { jobTypeIconFor, jobTypeLabelFor } from "@/entities/operation/jobMeta";
import { operationSummary } from "@/features/operations/registry";
import { useThinkingChoices } from "@/features/operations/workflows/useThinkingChoices";
import { formatCount } from "@/shared/lib/format";
import type { Workflow } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import { Icon } from "@/shared/ui/Icon";

interface WorkflowRunDialogProps {
  workflow: Workflow;
  scope: DialogScopeInfo;
  /** The files each step takes, where already known. */
  stepCounts?: readonly (number | undefined)[];
  busy?: boolean;
  onEdit: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}

function scopeSentence(scope: DialogScopeInfo): string {
  if (scope.kind === "selected") return "the selected files";
  if (scope.kind === "visible") return "the files in view";
  return "the whole folder";
}

/** Asked before a workflow queues its steps, so the scope and step list are confirmed first. */
export function WorkflowRunDialog({
  workflow,
  scope,
  stepCounts,
  busy = false,
  onEdit,
  onConfirm,
  onCancel,
}: WorkflowRunDialogProps) {
  const thinkingChoices = useThinkingChoices(workflow.steps);
  const countLabel = `${formatCount(scope.itemCount)} ${scope.itemCount === 1 ? "file" : "files"}`;
  return (
    <Dialog
      title={workflow.name}
      panelClassName="wf-run-dialog"
      busy={busy}
      onConfirm={onConfirm}
      onClose={onCancel}
      footer={
        <>
          <span className="wf-run-dialog__est">
            {scope.estimate
              ? `About ${scope.estimate.replace(/^about\s+/i, "")}`
              : scope.queuedAfter
                ? `Queues ${scope.queuedAfter}`
                : countLabel}
          </span>
          <Button
            disabled={busy}
            onClick={onEdit}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.stopPropagation();
            }}
          >
            Edit
          </Button>
          <Button variant="primary" busy={busy} busyLabel="Queueing..." onClick={onConfirm}>
            Run on {countLabel}
          </Button>
        </>
      }
    >
      <p className="wf-run-dialog__intro">
        Steps run one after another on {scopeSentence(scope)}. The file list is fixed when you
        start.
      </p>

      <ol className="wf-plan" aria-label="Steps">
        {workflow.steps.map((step, index) => {
          const count = stepCounts?.[index];
          return (
            <li key={`${index}-${step.job_type}`} className="wf-plan__item">
              <Icon icon={jobTypeIconFor(step.job_type)} className="wf-plan__icon" />
              <span className="wf-plan__copy">
                <b>{jobTypeLabelFor(step.job_type)}</b>
                <small>
                  {operationSummary(step, { thinkingChoices: thinkingChoices ?? [] })}
                  {step.on_failed_files === "continue" &&
                    index < workflow.steps.length - 1 &&
                    " · continues past failed files"}
                </small>
              </span>
              {count !== undefined && (
                <span className="wf-plan__count">
                  {formatCount(count)} {count === 1 ? "file" : "files"}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </Dialog>
  );
}
