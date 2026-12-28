import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import { MAX_STUDIO_WORKFLOWS } from "@/shared/constants";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import { iconNetwork, iconPlus, iconReplace, iconX, type AppIcon } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { ComfyPresetSummary } from "@/shared/types";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem } from "@/shared/ui/Menu";
import { Tooltip } from "@/shared/ui/Tooltip";
import { useStudio } from "@/workspaces/studio/hooks/studioContext";
import type { OpenWorkflow } from "@/workspaces/studio/lib/openWorkflow";
import { studioPresets } from "@/workspaces/studio/lib/presets";
import { countOf } from "@/workspaces/studio/lib/story";
import { changePreset } from "@/workspaces/studio/lib/storyActions";
import { addWorkflow, newWorkflow, removeWorkflow } from "@/workspaces/studio/lib/workflows";

interface WorkflowListProps {
  /** The one whose settings are shown below. */
  shown: OpenWorkflow;
  /** How many prompts each renders, by its id. */
  counts: ReadonlyMap<string, number>;
  /** The presets were read, so a workflow without one has lost it. */
  presetsRead: boolean;
  onShow: (workflowId: string) => void;
  /** Shows the workflow of the settings as a map. */
  onMap: () => void;
}

/** What renders the prompts: one workflow or several, each with settings of its own. */
export function WorkflowList({ shown, counts, presetsRead, onShow, onMap }: WorkflowListProps) {
  const { editor, workflows } = useStudio();
  const { data } = useQuery(comfyPresetsQueryOptions());
  const presets = studioPresets(data?.presets ?? []);
  const several = workflows.size > 1;
  const isThere = ({ name }: ComfyPresetSummary) =>
    [...workflows.values()].some(({ workflow }) => workflow.preset === name);
  const spare = presets.filter((preset) => !isThere(preset));
  const lost = presetsRead && !shown.preset;
  return (
    <section className="studio-settings__section">
      <div className="studio-settings__head">
        <h3>{several ? "Workflows" : "Workflow"}</h3>
        <IconButton
          icon={iconNetwork}
          label="Show the workflow map"
          size="xs"
          variant="ghost"
          disabled={!shown.preset}
          onClick={onMap}
        />
        <PresetMenu
          icon={iconPlus}
          label="Add a workflow"
          presets={spare}
          empty="Every preset that takes a prompt is in the project"
          disabled={workflows.size >= MAX_STUDIO_WORKFLOWS}
          onPick={(preset) => {
            const added = newWorkflow(preset);
            editor.edit(addWorkflow(added), {
              done: `${preset.name} is in the project. Choose it in the menu of a prompt or part.`,
            });
            onShow(added.id);
          }}
        />
      </div>
      <div
        className="studio-workflows"
        role={several ? "radiogroup" : undefined}
        aria-label={several ? "Workflows" : undefined}
      >
        {[...workflows.values()].map((open) => {
          const { id, preset } = open.workflow;
          const count = counts.get(id) ?? 0;
          const words = (
            <>
              <Tooltip content={preset} whenTruncated>
                <b>{preset}</b>
              </Tooltip>
              <small>
                {presetsRead && !open.preset
                  ? "Preset is missing"
                  : count === 0
                    ? "No prompts yet"
                    : countOf(count, "prompt")}
              </small>
            </>
          );
          return (
            <div
              key={id}
              className={classNames(
                "studio-workflow",
                several && open === shown && "studio-workflow--on",
                presetsRead && !open.preset && "studio-workflow--lost",
              )}
            >
              {several ? (
                <button
                  type="button"
                  role="radio"
                  aria-checked={open === shown}
                  className="studio-workflow__name"
                  onClick={() => onShow(id)}
                >
                  {words}
                </button>
              ) : (
                <div className="studio-workflow__name">{words}</div>
              )}
              <PresetMenu
                icon={iconReplace}
                label={several ? `Use another preset for ${preset}` : "Use another preset"}
                tooltip="Use another preset"
                presets={presets.filter(({ name }) => name !== preset)}
                empty="No other preset takes a prompt"
                describe={(entry) => isThere(entry) && "In the project, takes over the prompts"}
                onPick={(entry) => changePreset({ editor, workflows }, open, entry)}
              />
              {several && count === 0 && (
                <IconButton
                  icon={iconX}
                  label={`Remove ${preset}`}
                  tooltip="Remove from the project"
                  size="xs"
                  variant="ghost"
                  onClick={() => editor.edit(removeWorkflow(id))}
                />
              )}
            </div>
          );
        })}
      </div>
      {lost && (
        <p className="studio-settings__hint studio-settings__hint--warning" role="status">
          This preset is not in the presets folder any more. The prompts keep what they have; choose
          another one, or put it back.
        </p>
      )}
    </section>
  );
}

interface PresetMenuProps {
  icon: AppIcon;
  label: string;
  tooltip?: string;
  presets: readonly ComfyPresetSummary[];
  /** Said in place of the presets when there is none. */
  empty: string;
  describe?: (preset: ComfyPresetSummary) => ReactNode;
  disabled?: boolean;
  onPick: (preset: ComfyPresetSummary) => void;
}

function PresetMenu({
  icon,
  label,
  tooltip,
  presets,
  empty,
  describe,
  disabled,
  onPick,
}: PresetMenuProps) {
  const menu = usePopupMenu();
  return (
    <div ref={menu.rootRef}>
      <IconButton
        icon={icon}
        label={label}
        tooltip={tooltip}
        size="xs"
        variant="ghost"
        disabled={disabled}
        {...menu.triggerProps}
      />
      <Menu menu={menu} label={label} placement="bottom-end" className="studio-workflows__menu">
        {presets.map((preset) => (
          <MenuItem
            key={preset.name}
            label={preset.name}
            description={describe?.(preset) || undefined}
            onSelect={() => {
              menu.close();
              onPick(preset);
            }}
          />
        ))}
        {presets.length === 0 && <MenuItem label={empty} disabled onSelect={() => undefined} />}
      </Menu>
    </div>
  );
}
