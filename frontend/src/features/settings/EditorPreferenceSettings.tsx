import { useId } from "react";
import { SPELLCHECK_LANGUAGES, type EditorOptions } from "@/entities/preferences/editorPreferences";
import type { SpellcheckLanguage } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Select } from "@/shared/ui/Select";
import { SettingsGroup } from "./SettingsGroup";

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });

const LANGUAGE_OPTIONS = SPELLCHECK_LANGUAGES.map((code) => ({
  value: code,
  title: languageNames.of(code) ?? code,
})).sort((a, b) => a.title.localeCompare(b.title));

interface EditorPreferenceSettingsProps {
  value: EditorOptions;
  onChange: (value: EditorOptions) => void;
}

export function EditorPreferenceSettings({ value, onChange }: EditorPreferenceSettingsProps) {
  const languageId = useId();
  const change = (partial: Partial<EditorOptions>) => onChange({ ...value, ...partial });

  return (
    <>
      <SettingsGroup
        title="All editors"
        hint="Line layout in every text editor: captions and folder instructions."
      >
        <Checkbox
          variant="switch"
          label="Wrap long lines"
          checked={value.lineWrap}
          onChange={(lineWrap) => change({ lineWrap })}
        />
        <Checkbox
          variant="switch"
          label="Show line numbers"
          checked={value.lineNumbers}
          onChange={(lineNumbers) => change({ lineNumbers })}
        />
      </SettingsGroup>
      <SettingsGroup title="Captions" hint="Writing help in the caption editor.">
        <Checkbox
          variant="switch"
          label="Check spelling"
          hint="Uses the browser's dictionaries. Chrome and Edge may follow their own language settings instead."
          checked={value.captionSpellcheck}
          onChange={(captionSpellcheck) => change({ captionSpellcheck })}
        />
        <div className="settings-line">
          <label htmlFor={languageId}>Spelling language</label>
          <Select
            id={languageId}
            value={value.captionSpellcheckLanguage}
            disabled={!value.captionSpellcheck}
            onChange={(event) =>
              change({ captionSpellcheckLanguage: event.target.value as SpellcheckLanguage })
            }
          >
            {LANGUAGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.title}
              </option>
            ))}
          </Select>
        </div>
        <Checkbox
          variant="switch"
          label="Suggest words while typing"
          hint="Suggestions come from this folder's captions. Ctrl+Space still shows them when this is off."
          checked={value.captionSuggestions}
          onChange={(captionSuggestions) => change({ captionSuggestions })}
        />
      </SettingsGroup>
      <SettingsGroup title="Ideogram captions">
        <Checkbox
          variant="switch"
          label="Show bounding boxes"
          hint="Draws each element's box over its picture, with its number as in the caption."
          checked={value.showIdeogramBoxes}
          onChange={(showIdeogramBoxes) => change({ showIdeogramBoxes })}
        />
      </SettingsGroup>
    </>
  );
}
