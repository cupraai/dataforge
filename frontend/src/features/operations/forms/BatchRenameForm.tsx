import { useMemo } from "react";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import {
  defineOperation,
  type OperationFormProps,
  type OperationSampleProps,
} from "@/features/operations/defineOperation";
import {
  formatRenameTarget,
  renamePreviewOrder,
} from "@/features/operations/forms/batchRenamePreview";
import { hasControlChars } from "@/features/operations/forms/captionHelpers";
import { JobBeforeAfterTable } from "@/features/operations/sheet/JobSheetPrimitives";
import type { BatchRenameJobSettings, GalleryItem } from "@/shared/types";
import { Field, TextInput } from "@/shared/ui/Field";
import { NumberField } from "@/shared/ui/NumberField";

function exampleSourceName(item: GalleryItem | undefined): string {
  const name = item?.file.name ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name : "photo.png";
}

export function BatchRenameForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"batch_rename">) {
  const ordered = useMemo(
    () => renamePreviewOrder(context.scopedItems ?? context.folderItems),
    [context.folderItems, context.scopedItems],
  );
  const sampleCount = Math.max(ordered.length || context.scopeItemCount, 1);
  const firstSource = exampleSourceName(ordered[0]);
  const lastSource = exampleSourceName(ordered[ordered.length - 1]);
  const first = formatRenameTarget(value.stem, value.start_number, 0, sampleCount, firstSource);
  const last = formatRenameTarget(
    value.stem,
    value.start_number,
    sampleCount - 1,
    sampleCount,
    lastSource,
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

const DEFAULT_BATCH_RENAME = emptyAutomationSettings("").batch_rename;
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*]/;

export const batchRenameOperation = defineOperation({
  id: "batch_rename",
  description:
    "Gives files sequential names, together with their captions and other related files.",
  Form: BatchRenameForm,
  Sample: BatchRenameSample,

  toDraft(saved): BatchRenameJobSettings {
    return { ...DEFAULT_BATCH_RENAME, ...saved };
  },

  fromRun(settings): BatchRenameJobSettings {
    return { ...DEFAULT_BATCH_RENAME, ...settings };
  },

  problem(draft): string | null {
    const stem = draft.stem.trim();
    if (!stem) return "Enter a name stem.";
    if (
      stem === "." ||
      stem === ".." ||
      INVALID_FILENAME_CHARS.test(stem) ||
      hasControlChars(stem)
    ) {
      return 'A name cannot contain < > : " / \\ | ? *';
    }
    if (!Number.isInteger(draft.start_number) || draft.start_number < 0) {
      return "Start number must be 0 or higher.";
    }
    return null;
  },

  blocksPlan: (draft) => !Number.isInteger(draft.start_number) || draft.start_number < 0,

  toSettings(draft): BatchRenameJobSettings {
    return { stem: draft.stem.trim(), start_number: draft.start_number };
  },

  toStep(draft): BatchRenameJobSettings {
    return { ...draft };
  },
});
