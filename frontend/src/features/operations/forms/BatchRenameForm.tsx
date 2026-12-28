import { useMemo } from "react";
import type {
  OperationFormProps,
  OperationSampleProps,
} from "@/features/operations/defineOperation";
import {
  formatRenameTarget,
  renamePreviewOrder,
} from "@/features/operations/forms/batchRenamePreview";
import { JobBeforeAfterTable } from "@/features/operations/sheet/JobSheetPrimitives";
import { Field, TextInput } from "@/shared/ui/Field";
import { NumberField } from "@/shared/ui/NumberField";

export function BatchRenameForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"batch_rename">) {
  const sampleCount = Math.max(context.scopeItemCount, 1);
  const first = formatRenameTarget(value.stem, value.start_number, 0, sampleCount, "photo.png");
  const last = formatRenameTarget(
    value.stem,
    value.start_number,
    sampleCount - 1,
    sampleCount,
    "photo.png",
  );
  return (
    <div className="job-form__group">
      <div className="job-form__cols">
        <Field label="Name stem">
          {(control) => (
            <TextInput
              {...control}
              value={value.stem}
              disabled={disabled}
              spellCheck={false}
              placeholder="e.g. mountain"
              onChange={(event) => onChange({ stem: event.target.value })}
            />
          )}
        </Field>
        <NumberField
          above
          label="Start number"
          min={0}
          step={1}
          value={value.start_number}
          disabled={disabled}
          onChange={(start_number) => onChange({ start_number: start_number ?? 1 })}
        />
      </div>
      <p className="field__hint">
        Example: <code>{first}</code>
        {sampleCount > 1 && (
          <>
            {" "}
            to <code>{last}</code>
          </>
        )}
      </p>
    </div>
  );
}

export function BatchRenameSample({
  activeItems,
  value,
  plan,
}: OperationSampleProps<"batch_rename">) {
  const ordered = useMemo(() => renamePreviewOrder(activeItems), [activeItems]);
  if (plan.actionCount === 0 || ordered.length === 0) return null;
  const rows = ordered.slice(0, 7).map((item, index) => ({
    key: item.file.path,
    before: item.file.name,
    after: formatRenameTarget(
      value.stem,
      value.start_number,
      index,
      ordered.length,
      item.file.name,
    ),
  }));
  return <JobBeforeAfterTable rows={rows} />;
}
