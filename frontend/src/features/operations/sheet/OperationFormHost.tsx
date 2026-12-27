import type { OperationDrafts, OperationFormContext } from "@/features/operations/defineOperation";
import type { JobOutcomePlan } from "@/features/operations/operationPlan";
import { OPERATIONS } from "@/features/operations/registry";
import type { GalleryItem, OperationId } from "@/shared/types";

interface OperationFormHostProps<Id extends OperationId> {
  id: Id;
  drafts: OperationDrafts;
  onPatchDraft: <K extends OperationId>(jobType: K, patch: Partial<OperationDrafts[K]>) => void;
  disabled?: boolean;
  context: OperationFormContext;
}

/** Renders the registered `Form` for `id` with strict per-operation typing. */
export function OperationFormHost<Id extends OperationId>({
  id,
  drafts,
  onPatchDraft,
  disabled,
  context,
}: OperationFormHostProps<Id>) {
  const Form = OPERATIONS[id].Form;
  return (
    <Form
      value={drafts[id]}
      onChange={(patch) => onPatchDraft(id, patch)}
      disabled={disabled}
      context={context}
    />
  );
}

interface OperationSampleHostProps<Id extends OperationId> {
  id: Id;
  drafts: OperationDrafts;
  activeItems: readonly GalleryItem[];
  context: OperationFormContext;
  plan: JobOutcomePlan;
  disabled?: boolean;
}

/** Renders the registered `Sample` for `id` when the operation supplies one. */
export function OperationSampleHost<Id extends OperationId>({
  id,
  drafts,
  activeItems,
  context,
  plan,
  disabled,
}: OperationSampleHostProps<Id>) {
  const Sample = OPERATIONS[id].Sample;
  if (!Sample) return null;
  return (
    <Sample
      value={drafts[id]}
      activeItems={activeItems}
      context={context}
      plan={plan}
      disabled={disabled}
    />
  );
}
