import { useQuery } from "@tanstack/react-query";
import { LOADABLE_KINDS } from "@/entities/asset/model/loadableKind";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import { MAX_STUDIO_TEXT_LENGTH } from "@/shared/constants";
import { iconNetwork } from "@/shared/icons";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextArea } from "@/shared/ui/Field";
import { IconButton } from "@/shared/ui/IconButton";
import { Select } from "@/shared/ui/Select";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio, type OpenWorkflow } from "@/workspaces/studio/hooks/studioContext";
import { STORY_FIELD } from "@/workspaces/studio/hooks/useStudioKeys";
import { studioPresets } from "@/workspaces/studio/lib/presets";
import {
  presetSettings,
  setPerPrompt,
  setPreset,
  setShared,
} from "@/workspaces/studio/lib/settings";
import type { SlotGroup } from "@/workspaces/studio/lib/slots";
import { SettingField } from "./SettingField";

interface RenderSettingsProps {
  promptCount: number;
  sharedText: string;
  /** The presets were read, so a workflow without one has lost it. */
  presetsRead: boolean;
  /** Shows the workflow of the settings as a map. */
  onMap: () => void;
}

/** What every prompt shares. A setting can get a field on each prompt instead. */
export function RenderSettings({
  promptCount,
  sharedText,
  presetsRead,
  onMap,
}: RenderSettingsProps) {
  const { editor, workflows } = useStudio();
  const [open] = workflows.values();
  const { workflow, settings, groups } = open;
  return (
    <aside className="studio__side" aria-label="Render settings">
      <header className="studio__side-head">
        <h2>Render settings</h2>
        <span>
          {promptCount === 0
            ? "No prompts yet"
            : promptCount === 1
              ? "1 prompt"
              : `All ${promptCount} prompts`}
        </span>
      </header>
      <div className="studio-settings" data-scroll-lock-allow>
        <WorkflowChoice open={open} presetsRead={presetsRead} onMap={onMap} />
        {settings.length > 0 && (
          <section className="studio-settings__section">
            <div className="studio-settings__head">
              <h3>Settings</h3>
              <Tooltip content="Ticked settings get a field on every prompt. Left empty there, the value here is used.">
                <span className="studio-settings__per-prompt">Per prompt</span>
              </Tooltip>
            </div>
            <div className="studio-settings__rows">
              {settings.map((setting) => (
                <div key={setting.name} className="studio-settings__row">
                  <span className="studio-settings__name" aria-hidden="true">
                    {setting.name}
                  </span>
                  <SettingField
                    setting={setting}
                    value={workflow.inputs[setting.name]}
                    fallback={setting.fallback}
                    onChange={(value) => editor.edit(setShared(workflow.id, setting.name, value))}
                  />
                  <Checkbox
                    label={
                      <span className="studio-settings__hidden">
                        Set {setting.name} on each prompt
                      </span>
                    }
                    checked={workflow.per_prompt.includes(setting.name)}
                    onChange={(on) => editor.edit(setPerPrompt(workflow.id, setting.name, on))}
                  />
                </div>
              ))}
            </div>
          </section>
        )}
        <section className="studio-settings__section">
          <div className="studio-settings__head">
            <h3>References</h3>
          </div>
          <p className="studio-settings__hint">{takes(groups)}</p>
        </section>
        <Field
          label="Added to every prompt"
          hint="Sent after each prompt, such as a style or a quality note"
        >
          {(control) => (
            <TextArea
              {...control}
              {...STORY_FIELD}
              rows={4}
              maxLength={MAX_STUDIO_TEXT_LENGTH}
              value={sharedText}
              onChange={(event) => {
                const shared_text = event.target.value;
                editor.edit((story) => ({ ...story, shared_text }), { typing: "shared text" });
              }}
            />
          )}
        </Field>
      </div>
    </aside>
  );
}

const inWords = new Intl.ListFormat("en", { type: "conjunction" });

/** Names what a workflow takes: "Takes up to 9 images, 3 videos, and a First frame." */
function takes(groups: readonly SlotGroup[]): string {
  if (groups.length === 0) return "This workflow takes no references.";
  const numbered: string[] = [];
  const roles: string[] = [];
  for (const { name, kind, slots } of groups) {
    const { one, many } = LOADABLE_KINDS[kind];
    if (slots[0].number === null) roles.push(name);
    else numbered.push(`${slots.length} ${slots.length === 1 ? one : many}`);
  }
  const list = inWords.format([...numbered, ...roles]);
  return numbered.length > 0 ? `Takes up to ${list}.` : `Takes ${list}, if you like.`;
}

function WorkflowChoice({
  open,
  presetsRead,
  onMap,
}: {
  open: OpenWorkflow;
  presetsRead: boolean;
  onMap: () => void;
}) {
  const { editor, say } = useStudio();
  const { data } = useQuery(comfyPresetsQueryOptions());
  const { workflow, preset } = open;
  const presets = studioPresets(data?.presets ?? []);
  const lost = presetsRead && !preset;
  return (
    <section className="studio-settings__section">
      <div className="studio-settings__head">
        <h3>Workflow</h3>
        <IconButton
          icon={iconNetwork}
          label="Show the workflow map"
          size="xs"
          variant="ghost"
          disabled={!preset}
          onClick={onMap}
        />
      </div>
      <Select
        size="sm"
        aria-label="ComfyUI workflow"
        value={workflow.preset}
        onChange={(event) => {
          const chosen = presets.find(({ name }) => name === event.currentTarget.value);
          if (!chosen) return;
          editor.edit(setPreset(workflow.id, chosen.name, presetSettings(chosen)));
          say(null);
        }}
      >
        {!presets.some(({ name }) => name === workflow.preset) && (
          <option value={workflow.preset}>{workflow.preset}</option>
        )}
        {presets.map(({ name }) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </Select>
      {lost && (
        <p className="studio-settings__hint studio-settings__hint--warning" role="status">
          This preset is not in the presets folder any more. The prompts keep what they have; choose
          another one, or put it back.
        </p>
      )}
    </section>
  );
}
