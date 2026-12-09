import { useId } from "react";
import type { CaptionFormat } from "@/shared/types";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";

const FORMAT_OPTIONS: readonly SegmentOption<CaptionFormat>[] = [
  { value: "text", label: "Text" },
  { value: "ideogram", label: "Ideogram JSON" },
];

interface CaptionFormatFieldProps {
  value: CaptionFormat;
  disabled?: boolean;
  onChange: (value: CaptionFormat) => void;
}

/** The Format row of the jobs that write caption text. */
export function CaptionFormatField({ value, disabled = false, onChange }: CaptionFormatFieldProps) {
  const labelId = useId();

  return (
    <div className="field">
      <span id={labelId} className="field__label">
        Format
      </span>
      <SegmentedControl
        labelledBy={labelId}
        value={value}
        options={FORMAT_OPTIONS}
        stretch
        disabled={disabled}
        onChange={onChange}
      />
      <p className="field__hint">
        Ideogram JSON writes the text into high_level_description and keeps the rest of the JSON.
        New captions are .json files.
      </p>
    </div>
  );
}
