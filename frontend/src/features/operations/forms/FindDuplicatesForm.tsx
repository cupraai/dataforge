import type { OperationFormProps } from "@/features/operations/defineOperation";
import type { DuplicateThreshold } from "@/shared/types";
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
