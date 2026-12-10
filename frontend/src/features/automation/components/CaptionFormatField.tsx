import type { CaptionFormat } from "@/shared/types";
import { RadioTileGroup, type RadioTileOption } from "@/shared/ui/RadioTileGroup";

const FORMAT_OPTIONS: readonly RadioTileOption<CaptionFormat>[] = [
  { value: "text", title: "Prose", description: "Writes a prose caption." },
  {
    value: "ideogram",
    title: "Ideogram 4",
    description: "Writes an Ideogram 4 style JSON caption.",
  },
];

interface CaptionFormatFieldProps {
  value: CaptionFormat;
  disabled?: boolean;
  onChange: (value: CaptionFormat) => void;
}

/** The Format choice of the jobs that write caption text. */
export function CaptionFormatField({ value, disabled = false, onChange }: CaptionFormatFieldProps) {
  return (
    <RadioTileGroup
      value={value}
      options={FORMAT_OPTIONS}
      label="Format"
      disabled={disabled}
      onChange={onChange}
    />
  );
}
