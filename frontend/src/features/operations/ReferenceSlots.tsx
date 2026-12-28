import { useId } from "react";
import { MediaFilePicker } from "@/features/operations/MediaFilePicker";
import type { ComfyPresetReference, GalleryItem } from "@/shared/types";

interface ReferenceSlotsProps {
  /** The preset's titled loaders, in the order it lists them. */
  references: readonly ComfyPresetReference[];
  /** The chosen files by reference name. */
  files: Readonly<Record<string, string>>;
  items: readonly GalleryItem[];
  disabled: boolean;
  onChange: (files: Record<string, string>) => void;
}

/** One slot per reference. A slot stays where it is when another is emptied. */
export function ReferenceSlots({
  references,
  files,
  items,
  disabled,
  onChange,
}: ReferenceSlotsProps) {
  const labelId = useId();
  const hintId = useId();

  const choose = (name: string, path: string | null) => {
    const { [name]: _replaced, ...others } = files;
    onChange(path === null ? others : { ...others, [name]: path });
  };

  return (
    <div className="field">
      <span id={labelId} className="field__label">
        References, optional
      </span>
      <div
        className="reference-slots"
        role="group"
        aria-labelledby={labelId}
        aria-describedby={hintId}
      >
        {references.map((reference) => (
          <MediaFilePicker
            key={reference.name}
            tile
            kind={reference.kind}
            name={reference.name}
            value={files[reference.name] ?? null}
            items={items}
            disabled={disabled}
            onChange={(path) => choose(reference.name, path)}
          />
        ))}
      </div>
      <p id={hintId} className="field__hint">
        Empty ones are left out of the run.
      </p>
    </div>
  );
}
