import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import { setOwn, sharedFallback } from "@/workspaces/studio/lib/settings";
import type { Prompt } from "@/workspaces/studio/lib/story";
import { SettingField } from "./SettingField";

interface OwnSettingsProps {
  prompt: Prompt;
  open: OpenWorkflow;
}

/** The settings that have a field on every prompt; an empty one takes the shared value. */
export function OwnSettings({ prompt, open: { workflow, settings } }: OwnSettingsProps) {
  const { editor } = useStudio();
  return settings
    .filter(({ name }) => workflow.per_prompt.includes(name))
    .map((setting) => (
      <SettingField
        key={setting.name}
        named
        setting={setting}
        value={prompt.inputs[setting.name]}
        fallback={sharedFallback(setting, workflow)}
        onChange={(value, final) => editor.edit(setOwn(prompt.id, setting.name, value), { final })}
      />
    ));
}
