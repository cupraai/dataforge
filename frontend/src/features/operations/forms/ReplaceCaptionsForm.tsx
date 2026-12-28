import { useId, useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { emptyAutomationSettings } from "@/entities/operation/automationPreferences";
import { operationSampleQueryOptions } from "@/entities/operation/operationCatalog";
import {
  defineOperation,
  type OperationFormProps,
  type OperationSampleProps,
} from "@/features/operations/defineOperation";
import { CaptionSampleDiff } from "@/features/operations/sheet/CaptionSampleDiff";
import { CAPTION_BACKUP_DIR_NAME } from "@/shared/constants";
import { useDebouncedValue } from "@/shared/hooks/useDebouncedValue";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import type { CaptionReplaceMode, ReplaceCaptionsRunSettings } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextInput } from "@/shared/ui/Field";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";

const REPLACE_MODE_OPTIONS: readonly SegmentOption<CaptionReplaceMode>[] = [
  { value: "replace", label: "Replace" },
  { value: "prepend", label: "Add prefix" },
  { value: "append", label: "Add suffix" },
];

export function ReplaceCaptionsForm({
  value,
  onChange,
  disabled,
  context,
}: OperationFormProps<"replace_captions">) {
  const modeLabelId = useId();
  const isReplace = value.mode === "replace";
  const replacementLabel =
    value.mode === "replace"
      ? "Replace with"
      : value.mode === "prepend"
        ? "Text before each caption"
        : "Text after each caption";

  return (
    <>
      <div className="field">
        <span id={modeLabelId} className="field__label">
          Edit
        </span>
        <SegmentedControl
          labelledBy={modeLabelId}
          value={value.mode}
          options={REPLACE_MODE_OPTIONS}
          stretch
          disabled={disabled}
          onChange={(mode) => onChange({ mode })}
        />
      </div>

      {isReplace && (
        <Field
          label="Search for"
          error={context.replacePreviewError ?? undefined}
          hint={
            value.use_regex
              ? "Supports regex groups ($1, $2), multiline ^ and $, and \\n."
              : undefined
          }
        >
          {(control) => (
            <TextInput
              {...control}
              value={value.search}
              disabled={disabled}
              spellCheck={false}
              className={classNames(value.use_regex && "job-form__mono")}
              placeholder="e.g. mountain"
              onChange={(event) => onChange({ search: event.target.value })}
            />
          )}
        </Field>
      )}

      <Field label={replacementLabel}>
        {(control) => (
          <TextInput
            {...control}
            value={value.replacement}
            disabled={disabled}
            spellCheck={false}
            placeholder={isReplace ? "e.g. alpine" : "e.g. sks person, "}
            onChange={(event) => onChange({ replacement: event.target.value })}
          />
        )}
      </Field>

      <div className="job-form__checks-row">
        {isReplace && (
          <Checkbox
            label="Regular expression"
            checked={value.use_regex}
            disabled={disabled}
            onChange={(use_regex) => onChange({ use_regex })}
          />
        )}
        <Checkbox
          label="Match case"
          checked={value.case_sensitive}
          disabled={disabled}
          onChange={(case_sensitive) => onChange({ case_sensitive })}
        />
      </div>

      <Checkbox
        label="Back up captions first"
        hint={`Refreshes the copies in ${CAPTION_BACKUP_DIR_NAME}/ before anything changes.`}
        checked={value.backup ?? true}
        disabled={disabled}
        onChange={(backup) => onChange({ backup })}
      />
    </>
  );
}

export function ReplaceCaptionsSample({
  value,
  context,
  plan,
}: OperationSampleProps<"replace_captions">) {
  const hasQuery =
    value.mode === "replace" ? Boolean(value.search) : Boolean(value.replacement.trim());
  // Settled as text: draft fields produce a fresh object on every render.
  const debouncedSettingsJson = useDebouncedValue(
    JSON.stringify({
      mode: value.mode,
      search: value.search,
      replacement: value.replacement,
      use_regex: value.use_regex,
      case_sensitive: value.case_sensitive,
      backup: value.backup ?? true,
    } satisfies ReplaceCaptionsRunSettings),
    250,
  );
  const debouncedSettings = useMemo(
    () => JSON.parse(debouncedSettingsJson) as ReplaceCaptionsRunSettings,
    [debouncedSettingsJson],
  );
  const debouncedHasQuery =
    debouncedSettings.mode === "replace"
      ? Boolean(debouncedSettings.search)
      : Boolean(debouncedSettings.replacement.trim());

  const sampleQuery = useQuery({
    ...operationSampleQueryOptions(
      "replace_captions",
      context.folderPath,
      debouncedSettings,
      context.paths,
    ),
    enabled:
      Boolean(context.folderPath) && context.scopeItemCount > 0 && hasQuery && debouncedHasQuery,
    placeholderData: keepPreviousData,
  });

  const preview = sampleQuery.data;
  if (
    plan.actionCount === 0 ||
    !hasQuery ||
    !preview ||
    preview.error ||
    preview.samples.length === 0
  ) {
    return null;
  }
  const remaining = Math.max(0, preview.matched - preview.samples.length);
  return (
    <div className="job-diffs">
      {preview.samples.map((sample) => (
        <div key={sample.name} className="job-diff-row">
          <b className="job-diff-row__name">{sample.name}</b>
          <CaptionSampleDiff before={sample.before} after={sample.after} />
        </div>
      ))}
      {remaining > 0 && <p className="job-sample-note">and {formatCount(remaining)} more...</p>}
    </div>
  );
}

const DEFAULT_REPLACE_CAPTIONS = emptyAutomationSettings("").replace_captions;

export const replaceCaptionsOperation = defineOperation({
  id: "replace_captions",
  description: "Swaps text in every caption, or adds text to the start or end.",
  Form: ReplaceCaptionsForm,
  Sample: ReplaceCaptionsSample,

  toDraft(saved): ReplaceCaptionsRunSettings {
    return { ...DEFAULT_REPLACE_CAPTIONS, ...saved, backup: true };
  },

  fromRun(settings): ReplaceCaptionsRunSettings {
    return { ...DEFAULT_REPLACE_CAPTIONS, backup: true, ...settings };
  },

  problem(draft): string | null {
    if (draft.mode === "replace") {
      if (!draft.search) return "Enter something to search for.";
    } else if (!draft.replacement.trim()) {
      return "Enter the text to add.";
    }
    return null;
  },

  toSettings(draft): ReplaceCaptionsRunSettings {
    return {
      mode: draft.mode,
      search: draft.search,
      replacement: draft.replacement,
      use_regex: draft.use_regex,
      case_sensitive: draft.case_sensitive,
      backup: draft.backup ?? true,
    };
  },

  toStep(draft): ReplaceCaptionsRunSettings {
    return {
      mode: draft.mode,
      search: draft.search,
      replacement: draft.replacement,
      use_regex: draft.use_regex,
      case_sensitive: draft.case_sensitive,
      backup: draft.backup ?? true,
    };
  },
});
