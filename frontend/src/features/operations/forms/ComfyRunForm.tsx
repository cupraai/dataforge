import { useId, useMemo } from "react";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { ComfyPresetMap } from "@/features/operations/ComfyPresetMap";
import { ComfyPromptField } from "@/features/operations/ComfyPromptField";
import { CustomInputField } from "@/features/operations/CustomInputField";
import {
  defineOperation,
  type ComfyRunSheetDraft,
  type DraftContext,
  type OperationDraft,
  type OperationFormProps,
  type OperationRunSource,
  type OperationSampleProps,
} from "@/features/operations/defineOperation";
import {
  comfyDraftFromSaved,
  parseComfyInputs,
  parseComfySeed,
  presetReferenceFiles,
} from "@/features/operations/forms/comfyRunHelpers";
import { validateFilePrefix } from "@/features/operations/forms/editingHelpers";
import { MediaFilePicker } from "@/features/operations/MediaFilePicker";
import { ReferenceSlots } from "@/features/operations/ReferenceSlots";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import {
  COMFY_CAPTION_TOKEN,
  MAX_COMFY_GENERATE_COUNT,
  MAX_COMFY_GENERATE_PREFIX_LENGTH,
} from "@/shared/constants";
import type {
  ComfyEditJobSettings,
  ComfyRunMode,
  ComfyRunRunSettings,
  ComfyWorkflowMapRequest,
} from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextInput } from "@/shared/ui/Field";
import { NumberField } from "@/shared/ui/NumberField";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Select } from "@/shared/ui/Select";

const COMFY_CAPTION_TOKENS = [COMFY_CAPTION_TOKEN] as const;

export function ComfyRunForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"comfy_run">) {
  const modeLabelId = useId();
  const presets = context.comfyPresets;
  const selectedPreset = context.selectedComfyPreset;
  const presetMissing = context.comfyPresetMissing;
  const embedded = context.embedded;
  const editOnly = context.editingStep;

  const generating = Boolean(
    embedded || (!editOnly && (selectedPreset?.generates === true || value.mode === "generate")),
  );
  const effectiveMode: ComfyRunMode = generating ? "generate" : "edit";
  const visiblePresets = useMemo(
    () =>
      presets.filter((preset) => {
        if (editOnly) return preset.generates !== true;
        if (generating) return preset.generates === true || preset.source_kind !== null;
        return preset.generates !== true;
      }),
    [editOnly, generating, presets],
  );

  const presetOptions = visiblePresets.map((preset) => ({
    value: preset.name,
    label: preset.name,
  }));
  if (value.preset && !presetOptions.some((option) => option.value === value.preset)) {
    presetOptions.unshift({ value: value.preset, label: value.preset });
  }

  const promptBlocked = embedded
    ? !embedded.generation.accepts_prompt
    : selectedPreset?.accepts_prompt === false;
  const seedBlocked = embedded
    ? !embedded.generation.accepts_seed
    : generating
      ? selectedPreset?.accepts_generation_seed === false
      : selectedPreset?.accepts_seed === false;
  const startKind = embedded
    ? embedded.generation.source_kind
    : (selectedPreset?.source_kind ?? null);
  // A saved workflow is not tied to a folder, so its steps have no files to choose from.
  const references = editOnly
    ? []
    : ((embedded ? embedded.generation : selectedPreset)?.references ?? []);

  const pickPreset = (nextPreset: string, extra?: Partial<OperationDraft<"comfy_run">>) => {
    if (context.saved?.comfy_run) {
      onChange({
        ...comfyDraftFromSaved(context.saved.comfy_run, nextPreset, context.folderItems),
        ...extra,
        preset: nextPreset,
      });
    } else {
      onChange({ preset: nextPreset, inputs: {}, references: {}, ...extra });
    }
  };

  const presetHint = embedded
    ? `The workflow stored in ${embedded.mediaName} (${embedded.branch.label}).`
    : selectedPreset?.source_kind
      ? `Loads a ${selectedPreset.source_kind === "video" ? "video" : "picture"}${generating ? " to start from, if you choose one." : "."}`
      : references.length > 0
        ? "Makes new files from the prompt and the references you choose."
        : selectedPreset
          ? "Makes pictures without a source."
          : undefined;

  return (
    <>
      {!editOnly && !embedded && (
        <div className="field">
          <span id={modeLabelId} className="field__label">
            What the run does
          </span>
          <SegmentedControl
            labelledBy={modeLabelId}
            value={effectiveMode}
            options={[
              {
                value: "edit",
                label: "Edit files",
                disabled:
                  selectedPreset?.generates === true && presets.every((p) => p.generates === true),
              },
              { value: "generate", label: "Generate new files" },
            ]}
            stretch
            disabled={disabled}
            onChange={(mode) => {
              const canKeep =
                mode === "generate" ? selectedPreset !== null : selectedPreset?.generates !== true;
              const fallback =
                mode === "edit" ? presets.find((preset) => preset.generates !== true) : presets[0];
              if (!canKeep && fallback) {
                pickPreset(fallback.name, { mode });
              } else {
                onChange({ mode });
              }
            }}
          />
        </div>
      )}

      {embedded ? (
        <JobNotice title={`${embedded.mediaName}: ${embedded.branch.label}`}>
          Uses the workflow embedded in this file to generate new files.
        </JobNotice>
      ) : (
        <Field
          label="Preset"
          hint={presetHint}
          error={
            presetMissing
              ? `${value.preset} is no longer listed. Choose another preset.`
              : presets.length === 0
                ? "No ComfyUI workflow presets found."
                : undefined
          }
        >
          {(control) => (
            <Select
              id={control.id}
              value={value.preset}
              disabled={disabled || presetOptions.length === 0}
              className="job-form__select"
              onChange={(event) => pickPreset(event.currentTarget.value)}
            >
              {(presetOptions.length > 0
                ? presetOptions
                : [{ value: "", label: "No presets available" }]
              ).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}

      {promptBlocked ? (
        <p className="job-form__empty-note">
          Runs its saved prompt: this preset has no prompt input.
        </p>
      ) : (
        <ComfyPromptField
          value={value.prompt_text}
          blocked={false}
          disabled={Boolean(disabled)}
          placeholder={
            generating
              ? `Empty runs the prompt saved in the ${embedded ? "workflow" : "preset"}.`
              : "Describe what to change; {caption} inserts each file's caption."
          }
          hint={
            generating
              ? `Empty runs the prompt saved in the ${embedded ? "workflow" : "preset"}.`
              : `${COMFY_CAPTION_TOKEN} is replaced by each file's caption.`
          }
          tokens={generating ? undefined : COMFY_CAPTION_TOKENS}
          onChange={(prompt_text) => onChange({ prompt_text })}
        />
      )}

      {(!seedBlocked || (selectedPreset?.inputs.length ?? 0) > 0) && (
        <div className="job-form__cols">
          {!seedBlocked && (
            <Field label="Seed">
              {(control) => (
                <TextInput
                  {...control}
                  type="number"
                  inputMode="numeric"
                  value={value.seed}
                  disabled={disabled}
                  placeholder={
                    generating
                      ? "Random"
                      : selectedPreset?.saved_seed !== null &&
                          selectedPreset?.saved_seed !== undefined
                        ? String(selectedPreset.saved_seed)
                        : "Preset's own"
                  }
                  onChange={(event) => onChange({ seed: event.target.value })}
                />
              )}
            </Field>
          )}
          {selectedPreset?.inputs.map((input) => (
            <CustomInputField
              key={input.name}
              input={input}
              text={value.inputs[input.name] ?? ""}
              disabled={Boolean(disabled)}
              onChange={(text) => onChange({ inputs: { ...value.inputs, [input.name]: text } })}
            />
          ))}
        </div>
      )}

      {generating && startKind && (
        <Field label={`Start ${startKind}, optional`}>
          {() => (
            <MediaFilePicker
              kind={startKind}
              name={`start ${startKind}`}
              value={value.start_path}
              items={context.folderItems}
              disabled={Boolean(disabled)}
              onChange={(start_path) => onChange({ start_path })}
            />
          )}
        </Field>
      )}

      {references.length > 0 && (
        <ReferenceSlots
          references={references}
          files={value.references}
          items={context.folderItems}
          disabled={Boolean(disabled)}
          onChange={(files) => onChange({ references: files })}
        />
      )}

      {generating ? (
        <>
          <div className="job-form__cols">
            <NumberField
              above
              label="Generations"
              min={1}
              max={MAX_COMFY_GENERATE_COUNT}
              step={1}
              value={value.count}
              disabled={disabled}
              onChange={(count) => onChange({ count: count ?? 1 })}
            />
            <Field label="File name prefix">
              {(control) => (
                <TextInput
                  {...control}
                  maxLength={MAX_COMFY_GENERATE_PREFIX_LENGTH}
                  value={value.name_prefix}
                  disabled={disabled}
                  placeholder={embedded ? embedded.mediaName.replace(/\.[^.]+$/, "") : value.preset}
                  onChange={(event) => onChange({ name_prefix: event.target.value })}
                />
              )}
            </Field>
          </div>
          {!promptBlocked && (
            <Checkbox
              label="Save as caption"
              hint="Saves the prompt beside each new file."
              checked={value.caption_from_prompt}
              disabled={disabled}
              onChange={(caption_from_prompt) => onChange({ caption_from_prompt })}
            />
          )}
        </>
      ) : (
        <Checkbox
          label="Replace candidates already waiting"
          checked={value.overwrite_candidates}
          disabled={disabled}
          onChange={(overwrite_candidates) => onChange({ overwrite_candidates })}
        />
      )}
    </>
  );
}

export function ComfyRunSample({ value, context }: OperationSampleProps<"comfy_run">) {
  const embedded = context.embedded;
  const selectedPreset = context.selectedComfyPreset;
  const generating = Boolean(
    embedded || selectedPreset?.generates === true || value.mode === "generate",
  );

  const parsedInputs = useMemo(
    () => parseComfyInputs(value.inputs, selectedPreset),
    [selectedPreset, value.inputs],
  );
  const parsedSeed = parseComfySeed(value.seed);
  const presetReferences = (embedded ? embedded.generation : selectedPreset)?.references;

  const request = useMemo<ComfyWorkflowMapRequest>(
    () => ({
      preset: embedded ? "" : value.preset,
      source: embedded ? { path: embedded.mediaPath, node_id: embedded.nodeId } : null,
      mode: generating ? "generate" : "edit",
      prompt_text: value.prompt_text,
      seed: parsedSeed,
      inputs: parsedInputs,
      start_path: generating ? value.start_path : null,
      references: presetReferenceFiles(value.references, presetReferences ?? []),
    }),
    [
      embedded,
      generating,
      parsedInputs,
      parsedSeed,
      presetReferences,
      value.preset,
      value.prompt_text,
      value.references,
      value.start_path,
    ],
  );

  if (!embedded && !value.preset) return null;
  // As saved it loads every reference, while a run leaves the empty ones out.
  const saved = presetReferences?.length ? undefined : embedded?.branch;
  return <ComfyPresetMap request={request} saved={saved} />;
}

const DEFAULT_COMFY_RUN = emptyAutomationSettings("").comfy_run;

function comfyDraftFromRun(
  settings: OperationRunSource<"comfy_run">,
  context: DraftContext,
): ComfyRunSheetDraft {
  const remembered = context.saved?.comfy_run ?? DEFAULT_COMFY_RUN;
  const base = comfyDraftFromSaved(remembered, settings.preset, context.folderItems);
  const inputs: Record<string, string> = {};
  if (settings.inputs) {
    for (const [key, value] of Object.entries(settings.inputs)) {
      inputs[key] = typeof value === "boolean" ? (value ? "on" : "off") : String(value);
    }
  }
  return {
    preset: settings.preset ?? base.preset,
    mode: "mode" in settings && settings.mode !== undefined ? settings.mode : base.mode,
    prompt_text: settings.prompt_text ?? base.prompt_text,
    seed:
      settings.seed !== undefined
        ? settings.seed !== null
          ? String(settings.seed)
          : ""
        : base.seed,
    inputs: settings.inputs ? inputs : base.inputs,
    overwrite_candidates: settings.overwrite_candidates ?? base.overwrite_candidates,
    start_path:
      "start_path" in settings && settings.start_path !== undefined
        ? settings.start_path
        : base.start_path,
    references:
      "references" in settings && settings.references !== undefined
        ? settings.references
        : base.references,
    count: "count" in settings && settings.count !== undefined ? settings.count : base.count,
    name_prefix:
      "name_prefix" in settings && settings.name_prefix !== undefined
        ? settings.name_prefix
        : base.name_prefix,
    caption_from_prompt:
      "caption_from_prompt" in settings && settings.caption_from_prompt !== undefined
        ? settings.caption_from_prompt
        : base.caption_from_prompt,
  };
}

export const comfyRunOperation = defineOperation({
  id: "comfy_run",
  description: "Runs a preset on each file, or makes new files from it.",
  Form: ComfyRunForm,
  Sample: ComfyRunSample,

  toDraft(saved, context): ComfyRunSheetDraft {
    return comfyDraftFromSaved(saved, undefined, context.folderItems);
  },

  fromRun(settings, context): ComfyRunSheetDraft {
    return comfyDraftFromRun(settings, context);
  },

  problem(draft, context): string | null {
    if (context.comfyPresetMissing) return "Choose an available preset.";
    if (!context.comfyEmbedded && !draft.preset) return "Choose a preset.";
    if (draft.seed.trim() && !/^\d+$/.test(draft.seed.trim())) {
      return "Seed must be a whole number of 0 or more.";
    }
    if (context.comfyPreset) {
      for (const input of context.comfyPreset.inputs) {
        const raw = (draft.inputs[input.name] ?? "").trim();
        if (!raw) continue;
        if (input.kind === "integer" && !/^-?\d+$/.test(raw)) {
          return `${input.name} must be a whole number.`;
        }
        if (input.kind === "number" && !Number.isFinite(Number(raw))) {
          return `${input.name} must be a number.`;
        }
      }
    }
    if (context.comfyGenerating) {
      if (
        draft.prompt_text.includes(COMFY_CAPTION_TOKEN) &&
        context.comfyPreset?.accepts_prompt !== false
      ) {
        return `${COMFY_CAPTION_TOKEN} works only when editing files. Remove it from the prompt.`;
      }
      if (
        !Number.isInteger(draft.count) ||
        draft.count < 1 ||
        draft.count > MAX_COMFY_GENERATE_COUNT
      ) {
        return `Generations must be 1 to ${MAX_COMFY_GENERATE_COUNT}.`;
      }
      const prefixError = validateFilePrefix(draft.name_prefix);
      if (prefixError) return prefixError;
    }
    return null;
  },

  blocksPlan: (draft) =>
    !Number.isInteger(draft.count) ||
    draft.count < 1 ||
    draft.count > MAX_COMFY_GENERATE_COUNT ||
    draft.name_prefix.trim().length > MAX_COMFY_GENERATE_PREFIX_LENGTH,

  toSettings(draft, context): ComfyRunRunSettings {
    const generating = Boolean(context.comfyGenerating);
    return {
      preset: context.comfyEmbedded ? "" : draft.preset,
      ...(context.comfyEmbedded && {
        source: {
          path: context.comfyEmbedded.mediaPath,
          node_id: context.comfyEmbedded.nodeId,
        },
      }),
      seed: parseComfySeed(draft.seed),
      prompt_text: draft.prompt_text,
      inputs: parseComfyInputs(draft.inputs, context.comfyPreset),
      overwrite_candidates: draft.overwrite_candidates,
      mode: generating ? "generate" : "edit",
      start_path: generating ? draft.start_path : null,
      references: presetReferenceFiles(
        draft.references,
        (context.comfyEmbedded?.generation ?? context.comfyPreset)?.references ?? [],
      ),
      count: draft.count,
      name_prefix: draft.name_prefix.trim(),
      caption_from_prompt: draft.caption_from_prompt,
    };
  },

  toStep(draft, context): ComfyEditJobSettings {
    return {
      preset: draft.preset,
      seed: parseComfySeed(draft.seed),
      prompt_text: draft.prompt_text,
      inputs: parseComfyInputs(draft.inputs, context.comfyPreset),
      overwrite_candidates: draft.overwrite_candidates,
    };
  },
});
