import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { BulkScopeKind } from "@/features/automation/lib/bulkScope";
import { workflowsQueryOptions } from "@/features/workflows/api/workflows";
import type { WorkflowStepDialogContext } from "@/features/workflows/components/WorkflowEditorDialog";
import { foldersMatch } from "@/features/folder/lib/folderPath";
import { useChanged } from "@/shared/hooks/useChanged";
import { useStepCounts } from "@/features/workflows/hooks/useStepCounts";
import type { GalleryItem, Workflow } from "@/shared/types";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import { estimateLabel, type JobEstimator } from "@/features/jobs/lib/jobEstimate";

interface UseWorkflowHostOptions {
  folder: string | undefined;
  folderLabel: string;
  /** The scope a job started now would run on, without the queue note. */
  liveScope: DialogScopeInfo;
  scopeKind: BulkScopeKind;
  /** Every file of the folder. */
  folderItems: readonly GalleryItem[];
  folderItemCount: number;
  getJobPaths: () => string[] | undefined;
  queuedAfter: string | undefined;
  /** Paces the run dialog's estimate from past runs of each step. */
  estimate?: JobEstimator;
  comfyEditPresetsAvailable: boolean;
  runWorkflow: (folderPath: string, name: string, paths?: string[]) => Promise<unknown[] | null>;
  startingWorkflow: { folder: string; name: string } | null;
}

/** Saved workflows for the toolbar menu and Quick actions. */
export interface WorkflowActions {
  workflows: readonly Workflow[];
  /** The workflow whose run is being queued in this folder. */
  startingWorkflow: string | null;
  onRunWorkflow: (name: string) => void;
  /** Opens the editor on `name`, or on a new workflow when null. */
  onEditWorkflows: (name: string | null) => void;
}

export interface WorkflowOverlaysState {
  run: {
    workflow: Workflow;
    scope: DialogScopeInfo;
    stepCounts: readonly (number | undefined)[];
    busy: boolean;
    onConfirm: () => void;
    onEdit: () => void;
    onCancel: () => void;
  } | null;
  editor: {
    workflows: readonly Workflow[];
    initialName: string | null;
    stepDialogs: WorkflowStepDialogContext;
    onRun: (name: string) => void;
    onClose: () => void;
  } | null;
}

/** Every step's estimate added up, the first also waiting for the queue; null if one has none. */
function workflowSeconds(
  workflow: Workflow,
  files: number,
  stepCounts: readonly (number | undefined)[],
  estimate: JobEstimator,
): number | null {
  let total = 0;
  for (const [index, step] of workflow.steps.entries()) {
    const preset = step.job_type === "comfy_run" ? step.settings.preset : undefined;
    const seconds = estimate(
      { jobType: step.job_type, preset, generates: false },
      stepCounts[index] ?? files,
      index === 0,
    );
    if (seconds === null) return null;
    total += seconds;
  }
  return total;
}

interface PendingRun {
  name: string;
  scope: DialogScopeInfo;
  paths: string[] | undefined;
}

export function useWorkflowHost({
  folder,
  folderLabel,
  liveScope,
  scopeKind,
  folderItems,
  folderItemCount,
  getJobPaths,
  queuedAfter,
  estimate,
  comfyEditPresetsAvailable,
  runWorkflow,
  startingWorkflow,
}: UseWorkflowHostOptions) {
  const workflowsQuery = useQuery(workflowsQueryOptions());
  const workflows = useMemo(() => workflowsQuery.data?.workflows ?? [], [workflowsQuery.data]);
  const [pendingRun, setPendingRun] = useState<PendingRun | null>(null);
  const [editing, setEditing] = useState<{ name: string | null } | null>(null);

  if (useChanged(folder)) {
    setPendingRun(null);
    setEditing(null);
  }

  const onRunWorkflow = useCallback(
    (name: string) => {
      const paths = getJobPaths();
      // An emptied selection never widens to the whole folder.
      if (!folder || paths?.length === 0) return;
      // The scope is fixed now, as for any job: later selection changes do not reach the run.
      const itemCount = paths?.length ?? liveScope.itemCount;
      const whole = liveScope.kind !== "selected" && itemCount === folderItemCount;
      setPendingRun({
        name,
        scope: { ...liveScope, itemCount, ...(whole && { kind: "folder" }) },
        paths: paths ? [...paths] : undefined,
      });
    },
    [folder, folderItemCount, getJobPaths, liveScope],
  );

  const onEditWorkflows = useCallback((name: string | null) => {
    setPendingRun(null);
    setEditing({ name });
  }, []);

  const runningHere =
    startingWorkflow && folder && foldersMatch(startingWorkflow.folder, folder)
      ? startingWorkflow.name
      : null;

  const actions = useMemo<WorkflowActions>(
    () => ({ workflows, startingWorkflow: runningHere, onRunWorkflow, onEditWorkflows }),
    [onEditWorkflows, onRunWorkflow, runningHere, workflows],
  );

  const runWorkflowNamed = pendingRun
    ? workflows.find((workflow) => workflow.name === pendingRun.name)
    : undefined;

  const countScope = useMemo(() => {
    if (!pendingRun || !runWorkflowNamed) return null;
    const { paths } = pendingRun;
    const wanted = paths ? new Set(paths) : null;
    return {
      steps: runWorkflowNamed.steps,
      items: wanted ? folderItems.filter((item) => wanted.has(item.path)) : folderItems,
      paths: paths ?? null,
    };
  }, [folderItems, pendingRun, runWorkflowNamed]);
  const stepCounts = useStepCounts(folder ?? "", countScope);

  const overlays: WorkflowOverlaysState = {
    run:
      pendingRun && runWorkflowNamed && folder
        ? {
            workflow: runWorkflowNamed,
            scope: {
              ...pendingRun.scope,
              queuedAfter,
              estimate: estimateLabel(
                estimate
                  ? workflowSeconds(
                      runWorkflowNamed,
                      pendingRun.scope.itemCount,
                      stepCounts,
                      estimate,
                    )
                  : null,
              ),
            },
            stepCounts,
            busy: runningHere === pendingRun.name,
            onConfirm: () => {
              void runWorkflow(folder, pendingRun.name, pendingRun.paths).then((jobs) => {
                if (jobs) setPendingRun(null);
              });
            },
            onEdit: () => onEditWorkflows(pendingRun.name),
            onCancel: () => setPendingRun(null),
          }
        : null,
    editor:
      editing && folder
        ? {
            workflows,
            initialName: editing.name,
            stepDialogs: {
              folderPath: folder,
              folderLabel,
              itemCount: liveScope.itemCount,
              folderItemCount,
              scopeKind,
              getJobPaths,
              comfyEditPresetsAvailable,
            },
            onRun: (name) => {
              setEditing(null);
              onRunWorkflow(name);
            },
            onClose: () => setEditing(null),
          }
        : null,
  };

  return { actions, overlays };
}
