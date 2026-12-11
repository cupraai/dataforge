import { iconFileBraces, iconFileText, iconSpellCheck2 } from "@/shared/icons";
import { SPELLCHECK_LANGUAGES, type EditorOptions } from "@/shared/preferences/editorPreferences";
import type { SpellcheckLanguage } from "@/shared/types";
import { DialogSelect, type DialogSelectOption } from "@/shared/ui/DialogSelect";
import { Checkbox } from "@/shared/ui/Checkbox";
import { SettingsGroup } from "./SettingsGroup";

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

const LANGUAGE_OPTIONS: DialogSelectOption<SpellcheckLanguage>[] = SPELLCHECK_LANGUAGES.map(
  (code) => ({ value: code, title: languageNames.of(code) ?? code }),
).sort((a, b) => a.title.localeCompare(b.title));

interface EditorPreferenceSettingsProps {
  value: EditorOptions;
  disabled: boolean;
  onChange: (value: EditorOptions) => void;
}

export function EditorPreferenceSettings({
  value,
  disabled,
  onChange,
}: EditorPreferenceSettingsProps) {
  const change = (partial: Partial<EditorOptions>) => onChange({ ...value, ...partial });

  return (
    <>
      <SettingsGroup
        title="All editors"
        icon={iconFileText}
        hint="Line layout in every text editor: captions, folder instructions, and training templates."
      >
        <div className="settings-group__checks">
          <Checkbox
            label="Wrap long lines"
            checked={value.lineWrap}
            disabled={disabled}
            onChange={(lineWrap) => change({ lineWrap })}
          />
          <Checkbox
            label="Show line numbers"
            checked={value.lineNumbers}
            disabled={disabled}
            onChange={(lineNumbers) => change({ lineNumbers })}
          />
        </div>
      </SettingsGroup>
      <SettingsGroup
        title="Captions"
        icon={iconSpellCheck2}
        hint="Writing help in the caption editor."
      >
        <div className="settings-dialog__row">
          <Checkbox
            label="Check spelling"
            hint="Uses the browser's dictionaries. Chrome and Edge may follow their own language settings instead."
            checked={value.captionSpellcheck}
            disabled={disabled}
            onChange={(captionSpellcheck) => change({ captionSpellcheck })}
          />
          <DialogSelect
            label="Spelling language"
            value={value.captionSpellcheckLanguage}
            options={LANGUAGE_OPTIONS}
            disabled={disabled || !value.captionSpellcheck}
            onChange={(captionSpellcheckLanguage) => change({ captionSpellcheckLanguage })}
          />
        </div>
        <Checkbox
          label="Suggest words while typing"
          hint="Suggestions come from this folder's captions. Ctrl+Space still shows them when this is off."
          checked={value.captionSuggestions}
          disabled={disabled}
          onChange={(captionSuggestions) => change({ captionSuggestions })}
        />
      </SettingsGroup>
      <SettingsGroup title="Ideogram captions" icon={iconFileBraces}>
        <Checkbox
          label="Show bounding boxes"
          hint="Draws each element's box over its image, with a matching numbered chip in the caption editor."
          checked={value.showIdeogramBoxes}
          disabled={disabled}
          onChange={(showIdeogramBoxes) => change({ showIdeogramBoxes })}
        />
      </SettingsGroup>
    </>
  );
}
