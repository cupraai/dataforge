import type { Ref } from "react";
import { percent } from "@/features/videoEditor/lib/sliderUnits";
import type { Clip } from "@/features/videoEditor/lib/timeline";
import { iconAlignCenter, iconAlignLeft, iconAlignRight } from "@/shared/icons";
import type { VideoProjectTitle } from "@/shared/types";
import { TextArea } from "@/shared/ui/Field";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { FontPicker } from "./FontPicker";
import { InspectorSlider, Section, type ClipEdit } from "./InspectorParts";

const ALIGN_OPTIONS: readonly SegmentOption<VideoProjectTitle["align"]>[] = [
  { value: "left", label: "Left", icon: iconAlignLeft },
  { value: "center", label: "Center", icon: iconAlignCenter },
  { value: "right", label: "Right", icon: iconAlignRight },
];

/** What a title says and how its letters look. */
export function TextTab({
  title,
  textRef,
  onEdit,
}: {
  title: NonNullable<Clip["title"]>;
  textRef: Ref<HTMLTextAreaElement>;
  onEdit: ClipEdit;
}) {
  const set = (patch: Partial<VideoProjectTitle>, final: boolean) =>
    onEdit({ title: { ...title, ...patch } }, final);
  const position = (key: "x" | "y", label: string) => (
    <NumberField
      label={label}
      name={`Text position ${label}`}
      unit="%"
      min={0}
      max={100}
      step={0.1}
      nudge={0.5}
      value={title[key] * 100}
      onChange={(value) => set({ [key]: (value ?? 50) / 100 }, true)}
    />
  );
  return (
    <>
      <Section>
        <TextArea
          ref={textRef}
          className="video-editor__title-text"
          aria-label="Text"
          value={title.text}
          rows={3}
          maxLength={500}
          onChange={(event) => set({ text: event.target.value }, false)}
          onBlur={(event) => set({ text: event.target.value }, true)}
        />
      </Section>
      <Section title="Type">
        <FontPicker value={title.font ?? null} onChange={(font) => set({ font }, true)} />
        <InspectorSlider
          label="Size"
          name="Text size"
          value={title.size}
          resting={0.08}
          min={0.02}
          max={0.3}
          step={0.005}
          unit={percent}
          onChange={(size, final) => set({ size }, final)}
        />
      </Section>
      <Section title="Position">
        <SegmentedControl
          label="Alignment"
          size="sm"
          stretch
          icons
          value={title.align}
          options={ALIGN_OPTIONS}
          onChange={(align) => set({ align }, true)}
        />
        <div className="video-editor__columns">
          {position("x", "X")}
          {position("y", "Y")}
        </div>
      </Section>
      <Section title="Color">
        <div className="video-editor__columns">
          <Swatch label="Text" value={title.color} onChange={(color) => set({ color }, true)} />
          <Swatch
            label="Outline"
            value={title.outline_color}
            onChange={(outline_color) => set({ outline_color }, true)}
          />
        </div>
        <InspectorSlider
          label="Outline"
          name="Outline width"
          value={title.outline}
          resting={0.04}
          min={0}
          max={0.25}
          step={0.005}
          unit={percent}
          onChange={(outline, final) => set({ outline }, final)}
        />
      </Section>
    </>
  );
}

function Swatch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <label className="video-editor__swatch">
      <input
        type="color"
        value={value}
        aria-label={`${label} color`}
        onChange={(event) => onChange(event.target.value)}
      />
      <span>{label}</span>
    </label>
  );
}
