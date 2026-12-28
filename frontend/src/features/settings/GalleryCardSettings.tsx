import { CARD_ACTIONS, withCardAction } from "@/entities/asset/model/cardActions";
import {
  CARD_ACTION_IDS,
  DEFAULT_CARD_OPTIONS,
  MAX_CARD_CAPTION_LINES,
  type GalleryCardOptions,
} from "@/entities/preferences/cardOptions";
import { Checkbox } from "@/shared/ui/Checkbox";
import { SliderField } from "@/shared/ui/SliderField";
import { SettingsGroup } from "./SettingsGroup";

function captionLinesText(lines: number): string {
  if (lines === 0) return "Hidden";
  return `${lines} ${lines === 1 ? "line" : "lines"}`;
}

interface GalleryCardSettingsProps {
  value: GalleryCardOptions;
  onChange: (value: GalleryCardOptions) => void;
}

export function GalleryCardSettings({ value, onChange }: GalleryCardSettingsProps) {
  const change = (partial: Partial<GalleryCardOptions>) => onChange({ ...value, ...partial });

  return (
    <>
      <SettingsGroup
        title="Cards"
        hint="How much of each caption cards show, and which file details they add."
      >
        <SliderField
          label="Caption lines"
          min={0}
          max={MAX_CARD_CAPTION_LINES}
          rest={DEFAULT_CARD_OPTIONS.captionLines}
          value={value.captionLines}
          format={captionLinesText}
          onChange={(captionLines) => change({ captionLines })}
        />
        <Checkbox
          variant="switch"
          label="Show megapixels"
          checked={value.megapixels}
          onChange={(megapixels) => change({ megapixels })}
        />
        <Checkbox
          variant="switch"
          label="Show aspect ratio"
          checked={value.aspectRatio}
          onChange={(aspectRatio) => change({ aspectRatio })}
        />
      </SettingsGroup>
      <SettingsGroup
        title="Card actions"
        hint="Shown on a hovered card when they apply to its file."
      >
        <div className="settings-group__checks">
          {CARD_ACTION_IDS.map((action) => (
            <Checkbox
              key={action}
              label={CARD_ACTIONS[action].label}
              checked={value.cardActions.includes(action)}
              onChange={(on) =>
                change({ cardActions: withCardAction(value.cardActions, action, on) })
              }
            />
          ))}
        </div>
      </SettingsGroup>
      <SettingsGroup title="List">
        <Checkbox
          variant="switch"
          label="Show a caption preview"
          hint="The start of each caption, cut to one line."
          checked={value.listCaptionPreview}
          onChange={(listCaptionPreview) => change({ listCaptionPreview })}
        />
      </SettingsGroup>
    </>
  );
}
