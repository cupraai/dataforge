import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { defineOperation, type OperationFormProps } from "@/features/operations/defineOperation";
import type { DuplicateThreshold, FindDuplicatesJobSettings } from "@/shared/types";
import { RadioTileGroup, type RadioTileOption } from "@/shared/ui/RadioTileGroup";

const DUPLICATE_OPTIONS: readonly RadioTileOption<DuplicateThreshold>[] = [
  { value: "exact", title: "Exact", description: "Only files that look identical." },
  { value: "near", title: "Near", description: "Crops, re-encodes, and small edits." },
  { value: "loose", title: "Loose", description: "Anything similar. Expect false matches." },
];

export function FindDuplicatesForm({
  value,
  onChange,
  disabled,
}: OperationFormProps<"find_duplicates">) {
  return (
    <RadioTileGroup
      label="How alike"
      value={value.threshold}
      options={DUPLICATE_OPTIONS}
      disabled={disabled}
      onChange={(threshold) => onChange({ threshold })}
    />
  );
}

const DEFAULT_FIND_DUPLICATES = emptyAutomationSettings("").find_duplicates;

export const findDuplicatesOperation = defineOperation({
  id: "find_duplicates",
  description: "Groups pictures that look alike. Nothing is deleted until you decide in Review.",
  Form: FindDuplicatesForm,

  toDraft(saved): FindDuplicatesJobSettings {
    return { ...DEFAULT_FIND_DUPLICATES, ...saved };
  },

  fromRun(settings): FindDuplicatesJobSettings {
    return { ...DEFAULT_FIND_DUPLICATES, ...settings };
  },

  problem: () => null,

  toSettings(draft): FindDuplicatesJobSettings {
    return { threshold: draft.threshold };
  },

  toStep(draft): FindDuplicatesJobSettings {
    return { threshold: draft.threshold };
  },
});
