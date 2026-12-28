import { useId, useMemo } from "react";
import { ComfyPresetMap } from "@/features/operations/ComfyPresetMap";
import { ComfyPromptField } from "@/features/operations/ComfyPromptField";
import { CustomInputField } from "@/features/operations/CustomInputField";
import type {
  OperationDraft,
  OperationFormProps,
  OperationSampleProps,
} from "@/features/operations/defineOperation";
import {
  comfyDraftFromSaved,
  parseComfyInputs,
  parseComfySeed,
} from "@/features/operations/forms/comfyRunHelpers";
import { JobNotice } from "@/features/operations/sheet/JobSheetPrimitives";
import { StartFilePicker } from "@/features/operations/StartFilePicker";
import {
  COMFY_CAPTION_TOKEN,
  MAX_COMFY_GENERATE_COUNT,
  MAX_COMFY_GENERATE_PREFIX_LENGTH,
} from "@/shared/constants";
import type { ComfyRunMode, ComfyWorkflowMapRequest } from "@/shared/types";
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

  const pickPreset = (nextPreset: string, extra?: Partial<OperationDraft<"comfy_run">>) => {
    if (context.saved?.comfy_run) {
      onChange({
        ...comfyDraftFromSaved(context.saved.comfy_run, nextPreset, context.folderItems),
        ...extra,
        preset: nextPreset,
      });
    } else {
      onChange({ preset: nextPreset, inputs: {}, ...extra });
    }
  };

  const presetHint = embedded
    ? `The workflow stored in ${embedded.mediaName} (${embedded.branch.label}).`
    : selectedPreset?.source_kind
      ? `Loads a ${selectedPreset.source_kind === "video" ? "video" : "picture"}${generating ? " to start from, if you choose one." : "."}`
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
            <StartFilePicker
              kind={startKind}
              value={value.start_path}
              items={context.folderItems}
              disabled={Boolean(disabled)}
              onChange={(start_path) => onChange({ start_path })}
            />
          )}
        </Field>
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

  const request = useMemo<ComfyWorkflowMapRequest>(
    () => ({
      preset: embedded ? "" : value.preset,
      source: embedded ? { path: embedded.mediaPath, node_id: embedded.nodeId } : null,
      mode: generating ? "generate" : "edit",
      prompt_text: value.prompt_text,
      seed: parsedSeed,
      inputs: parsedInputs,
      start_path: generating ? value.start_path : null,
    }),
    [
      embedded,
      generating,
      parsedInputs,
      parsedSeed,
      value.preset,
      value.prompt_text,
      value.start_path,
    ],
  );

  if (!embedded && !value.preset) return null;
  return <ComfyPresetMap request={request} saved={embedded?.branch} />;
}
