import {
  JOB_TYPE_META,
  JOB_TYPES,
  jobGroupLabelFor,
  jobStartBlock,
  jobTypeIconFor,
  jobTypeLabelFor,
  type JobStartContext,
} from "@/entities/operation/jobMeta";
import type { Command } from "@/shared/commands/command";
import { quickActionRunJobId, quickActionRunWorkflowId } from "@/shared/commands/commandIds";
import { iconWorkflow } from "@/shared/icons";
import type { OperationId, Workflow } from "@/shared/types";

export interface RunJobCommandContext {
  startContext: JobStartContext;
  onRequestStart: (jobType: OperationId) => void;
}

export interface WorkflowRunCommandContext {
  startContext: JobStartContext;
  onRunWorkflow?: (name: string) => void;
}

export interface ManageWorkflowsCommandContext {
  workflows: readonly Workflow[];
  /** Opens the editor on `name`, or on a new workflow when null. */
  onEditWorkflows: (name: string | null) => void;
}

/** One command per operation, in catalog menu order; hidden without an open folder. */
export const RUN_JOB_COMMANDS: readonly Command<RunJobCommandContext>[] = JOB_TYPES.map((type) => ({
  id: quickActionRunJobId(type),
  title: () => jobTypeLabelFor(type),
  section: "run",
  icon: jobTypeIconFor(type),
  end: () => jobGroupLabelFor(type),
  detail: () => JOB_TYPE_META[type].menuDescription ?? "",
  showDisabledReasonInEnd: true,
  state: (context) => {
    if (!context.startContext.hasFolder) return "hidden";
    const { blocked, reason } = jobStartBlock(type, context.startContext);
    return blocked ? { disabled: reason ?? "" } : "enabled";
  },
  run: (context) => context.onRequestStart(type),
}));

export interface WorkflowRunCommand extends Command<WorkflowRunCommandContext> {
  readonly workflow: Workflow;
  readonly menuDescription: string;
}

/** Builds one command per saved workflow, shared by the palette and the Workflows menu. */
export function createWorkflowRunCommands(workflows: readonly Workflow[]): WorkflowRunCommand[] {
  return workflows.map((workflow) => ({
    workflow,
    menuDescription: workflow.steps.map((step) => jobTypeLabelFor(step.job_type)).join(", "),
    id: quickActionRunWorkflowId(workflow.name),
    title: () => `Run workflow: ${workflow.name}`,
    section: "workflows",
    icon: iconWorkflow,
    detail: () => workflow.steps.map((step) => jobTypeLabelFor(step.job_type)).join(" → "),
    keywords: "workflow chain",
    state: (context) => {
      if (!context.startContext.hasFolder) return "hidden";
      if (context.startContext.starting) return { disabled: "A job is already starting" };
      if (!context.onRunWorkflow) return { disabled: "Workflows unavailable" };
      return "enabled";
    },
    run: (context) => context.onRunWorkflow?.(workflow.name),
  }));
}

/** Opens the workflow editor on the first saved workflow, or a new one when none exist. */
export const MANAGE_WORKFLOWS_COMMAND: Command<ManageWorkflowsCommandContext> = {
  id: "cmd:manage-workflows",
  title: () => "Manage workflows...",
  section: "workflows",
  icon: iconWorkflow,
  detail: (context) =>
    context.workflows.at(0)
      ? "Edit, reorder, or create saved job chains"
      : "Create a saved job chain",
  keywords: "workflow chain pipeline steps edit new create delete rename",
  state: () => "enabled",
  run: (context) => context.onEditWorkflows(context.workflows.at(0)?.name ?? null),
};
