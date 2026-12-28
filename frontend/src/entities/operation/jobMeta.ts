import { MAY_GENERATE_JOBS } from "@/entities/operation/generatingJobs";
import { JOB_TYPE_LABELS } from "@/shared/constants";
import type { AppIcon } from "@/shared/icons";
import type { JobType, OperationId } from "@/shared/types";
import { JOB_DEFINITIONS, OPERATION_DEFINITIONS, OPERATION_IDS } from "./definitions/registry";
import {
  JOB_GROUP_DEFINITIONS,
  type JobAvailability,
  type JobGroup,
  type OperationDefinition,
} from "./definitions/types";

export type { JobAvailability, JobGroup };

// Menu order follows OPERATION_DEFINITIONS: Tools, Quick actions, and the jobs filter share it.
export const JOB_TYPE_META = OPERATION_DEFINITIONS;

type JobTypeWithStartUi<Ui extends "dialog" | "confirm"> = {
  [K in OperationId]: (typeof OPERATION_DEFINITIONS)[K]["startUi"] extends Ui ? K : never;
}[OperationId];

export type ConfirmableJobType = JobTypeWithStartUi<"confirm">;

export const JOB_TYPES = OPERATION_IDS;

function jobTypeMeta(type: OperationId): OperationDefinition {
  return OPERATION_DEFINITIONS[type];
}

export const JOB_GROUPS: Array<{
  id: JobGroup;
  label: string;
  types: OperationId[];
}> = JOB_GROUP_DEFINITIONS.map((group) => ({
  id: group.id,
  label: group.label,
  types: JOB_TYPES.filter((type) => jobTypeMeta(type).group === group.id),
})).filter((group) => group.types.length > 0);

/** False for a job that a workspace starts itself, which no menu, dialog or workflow can. */
export function isOperation(type: JobType): type is OperationId {
  return Object.hasOwn(OPERATION_DEFINITIONS, type);
}

/** The heading a job stands under, such as "Captions". */
export function jobGroupLabelFor(type: OperationId): string {
  return JOB_GROUPS.find((group) => group.types.includes(type))?.label ?? "";
}

export function jobTypeLabelFor(type: JobType): string {
  return JOB_TYPE_LABELS[type];
}

export interface JobStartContext {
  hasFolder: boolean;
  /** Another start request is in flight. */
  starting: boolean;
  /** Files in scope: the visible selection, or the visible results. */
  itemCount: number;
  availability: JobAvailability;
}

export interface JobStartBlock {
  blocked: boolean;
  /** Why, when the user can do something about it; null for transient or obvious blocks. */
  reason: string | null;
}

/** Whether a job can start now. Shared by Tools and Quick actions. */
export function jobStartBlock(type: OperationId, context: JobStartContext): JobStartBlock {
  const requirement = jobTypeMeta(type).requires;
  const reason = requirement && !context.availability[requirement.flag] ? requirement.reason : null;
  // Even an empty folder can take new files.
  const emptyScope = !MAY_GENERATE_JOBS.has(type) && context.itemCount === 0;
  return {
    blocked: !context.hasFolder || context.starting || emptyScope || reason !== null,
    reason,
  };
}

export function jobTypeIconFor(type: JobType): AppIcon {
  return JOB_DEFINITIONS[type].icon;
}

export const JOB_START_CONFIRM = Object.fromEntries(
  JOB_TYPES.filter((type) => OPERATION_DEFINITIONS[type].startUi === "confirm").map((type) => [
    type,
    (OPERATION_DEFINITIONS[type] as OperationDefinition).confirm!,
  ]),
) as Record<ConfirmableJobType, NonNullable<OperationDefinition["confirm"]>>;
