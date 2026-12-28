import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLiveComfyPresets } from "@/entities/comfy/useComfyPresets";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import type { OpenWorkflow } from "@/workspaces/studio/hooks/studioContext";
import { presetSettings } from "@/workspaces/studio/lib/settings";
import { presetSlots, usedSlots } from "@/workspaces/studio/lib/slots";
import type { Story } from "@/workspaces/studio/lib/story";

/** The story's workflows with what their presets take, kept in step with the presets folder. */
export function useStudioWorkflows(story: Story): {
  workflows: ReadonlyMap<string, OpenWorkflow>;
  /** Presets were read, so one that is not among them is really gone. */
  presetsRead: boolean;
} {
  useLiveComfyPresets();
  const { data } = useQuery(comfyPresetsQueryOptions());
  const presets = data?.presets;
  const { workflows } = story;
  const known = workflows.every(({ preset }) => presets?.some(({ name }) => name === preset));
  // Without its preset a workflow shows the slots in use, which only the prompts tell.
  const usedIn = known ? null : story;

  const open = useMemo(
    () =>
      new Map(
        workflows.map((workflow): [string, OpenWorkflow] => {
          const preset = presets?.find(({ name }) => name === workflow.preset) ?? null;
          return [
            workflow.id,
            {
              workflow,
              preset,
              groups: preset ? presetSlots(preset) : usedIn ? usedSlots(usedIn, workflow.id) : [],
              settings: preset ? presetSettings(preset) : [],
            },
          ];
        }),
      ),
    [presets, usedIn, workflows],
  );
  return { workflows: open, presetsRead: presets !== undefined };
}
