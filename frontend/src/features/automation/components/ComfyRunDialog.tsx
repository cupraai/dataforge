import { useId, useState } from "react";
import { jobTypeIconFor, jobTypeLabelFor } from "@/features/jobs/lib/jobMeta";
import { StartFilePicker } from "@/features/automation/components/StartFilePicker";
import { embeddedNamePrefix } from "@/features/automation/lib/embeddedGenerate";
import { estimateLabel, type JobEstimator } from "@/features/jobs/lib/jobEstimate";
import type { JobSettingsByType } from "@/features/automation/preferences/automationPreferences";
import type { EmbeddedGenerateWorkflow } from "@/features/automation/types";
import {
  useComfyPresetForm,
  type ResolvedPresetValues,
} from "@/features/automation/hooks/useComfyPresetForm";
import {
  COMFY_CAPTION_TOKEN,
  MAX_COMFY_GENERATE_COUNT,
  MAX_COMFY_GENERATE_PREFIX_LENGTH,
} from "@/shared/constants";
import { iconPencil, iconSparkles } from "@/shared/icons";
import type { ComfyRunMode, GalleryItem } from "@/shared/types";
import { Checkbox } from "@/shared/ui/Checkbox";
import type { DialogScopeInfo } from "@/shared/ui/DialogScope";
import { Field, TextInput } from "@/shared/ui/Field";
import { GuardedDialog } from "@/shared/ui/GuardedDialog";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";
import { ComfyJobFooter } from "./ComfyJobFooter";
import { ComfyPresetFields } from "./ComfyPresetFields";

export interface ComfyRunSettings extends ResolvedPresetValues {
  /** The run makes new files, so the job ignores the scope. */
  generates: boolean;
  overwriteCandidates: boolean;
  count: number;
  /** Empty names the files after the preset. */
  namePrefix: string;
  captionFromPrompt: boolean;
}

interface ComfyRunDialogProps {
  /** The files an editing preset runs on. */
  scope: DialogScopeInfo;
  /** Where a generating preset's new files go. */
  destinationScope: DialogScopeInfo;
  initialSettings: JobSettingsByType["comfy_run"];
  busy?: boolean;
  /** Replaces the start label, as when the dialog edits a workflow step instead. */
  confirmLabel?: string;
  /** Lists only presets that edit files: a workflow step runs on files chosen beforehand. */
  editOnly?: boolean;
  /** Uses the workflow embedded in the selected file for each generation. */
  embedded?: EmbeddedGenerateWorkflow;
  /** The open folder's media, offered as a generation's start file. */
  folderItems: readonly GalleryItem[];
  /** Paces the scope row's estimate by preset and mode; absent while editing a workflow step. */
  estimate?: JobEstimator;
  onConfirm: (settings: ComfyRunSettings) => void;
  onCancel: () => void;
}

/** Only an edit fills these in, so only an edit's prompt marks them. */
const EDIT_PROMPT_TOKENS = [COMFY_CAPTION_TOKEN];

/** Characters Windows refuses in a file name, besides control characters; the backend refuses
 * the same set. */
const UNSAFE_NAME = /[<>:"/\\|?*]/;

function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) < 0x20) return true;
  }
  return false;
}

function prefixError(prefix: string): string | null {
  if (prefix.length > MAX_COMFY_GENERATE_PREFIX_LENGTH) {
    return `The file name prefix can be at most ${MAX_COMFY_GENERATE_PREFIX_LENGTH} characters.`;
  }
  if (
    UNSAFE_NAME.test(prefix) ||
    hasControlCharacter(prefix) ||
    prefix.startsWith(".") ||
    /[. ]$/.test(prefix)
  ) {
    return 'The file name prefix cannot contain < > : " / \\ | ? *, start with a dot, or end with a dot or space.';
  }
  return null;
}

function modeOptions(canEdit: boolean, canGenerate: boolean): SegmentOption<ComfyRunMode>[] {
  return [
    {
      value: "edit",
      label: "Edit",
      icon: iconPencil,
      hint: canEdit
        ? "Runs each file in the scope through the workflow, as candidates to review."
        : "This workflow loads no file to edit.",
      disabled: !canEdit,
    },
    {
      value: "generate",
      label: "Generate",
      icon: iconSparkles,
      hint: canGenerate
        ? "Makes new files in the folder."
        : "A workflow step edits the files it is given.",
      disabled: !canGenerate,
    },
  ];
}

/** A remembered start file is offered again only while it is in the open folder. */
function withStartsIn(
  settings: JobSettingsByType["comfy_run"],
  items: readonly GalleryItem[],
): JobSettingsByType["comfy_run"] {
  const paths = new Set(items.map((item) => item.path));
  return {
    ...settings,
    by_preset: Object.fromEntries(
      Object.entries(settings.by_preset).map(([name, saved]) => [
        name,
        saved.start_path && !paths.has(saved.start_path) ? { ...saved, start_path: null } : saved,
      ]),
    ),
  };
}

function parseCount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const count = Number(trimmed);
  return count >= 1 && count <= MAX_COMFY_GENERATE_COUNT ? count : null;
}

export function ComfyRunDialog({
  scope,
  destinationScope,
  initialSettings,
  busy = false,
  confirmLabel,
  editOnly = false,
  embedded,
  folderItems,
  estimate,
  onConfirm,
  onCancel,
}: ComfyRunDialogProps) {
  // Read once: the form drafts from its first value.
  const [remembered] = useState(() => withStartsIn(initialSettings, folderItems));
  const form = useComfyPresetForm(remembered, editOnly ? "edit" : "run", embedded);
  const generates = form.mode === "generate";
  const [overwrite, setOverwrite] = useState(initialSettings.overwrite_candidates);
  // Held as text so the field can be emptied mid-edit instead of snapping back.
  const [countText, setCountText] = useState(String(initialSettings.count));
  const [namePrefix, setNamePrefix] = useState(initialSettings.name_prefix);
  const [captionFromPrompt, setCaptionFromPrompt] = useState(initialSettings.caption_from_prompt);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const ready = form.state.status === "ready";
  // A workflow step runs later, so only starting now needs ComfyUI to answer.
  const comfyBlocks =
    !editOnly && !(form.state.status === "ready" && form.state.service === "ready");
  const defaultPrefix = embedded ? embeddedNamePrefix(embedded) : form.preset;
  const shownPrefix = namePrefix.trim() || defaultPrefix || "generated";
  // A step's scope is fixed when the workflow runs, not now.
  const nothingToEdit = !generates && !editOnly && scope.itemCount === 0;

  const handleConfirm = () => {
    if (busy || !ready || nothingToEdit || comfyBlocks) return;

    const resolved = form.resolve();
    if ("error" in resolved) {
      setError(resolved.error);
      return;
    }
    // Only a generation reads these, so a stale value never blocks an edit.
    const count = generates ? parseCount(countText) : initialSettings.count;
    if (count === null) {
      setError(`Generations must be a whole number from 1 to ${MAX_COMFY_GENERATE_COUNT}.`);
      return;
    }
    const prefix = namePrefix.trim();
    // The backend refuses the same: a generation edits no file whose caption it could use.
    if (generates && resolved.values.promptText.includes(COMFY_CAPTION_TOKEN)) {
      setError(
        `${COMFY_CAPTION_TOKEN} stands for the caption of each file being edited, so it works only in Edit. Remove it from the prompt to generate.`,
      );
      return;
    }
    const badPrefix = generates ? prefixError(prefix) : null;
    if (badPrefix) {
      setError(badPrefix);
      return;
    }

    setError(null);
    onConfirm({
      ...resolved.values,
      generates,
      overwriteCandidates: overwrite,
      count,
      namePrefix: generates ? prefix : initialSettings.name_prefix,
      captionFromPrompt,
    });
  };

  const edited = () => setError(null);
  const runs = generates ? (parseCount(countText) ?? 0) : scope.itemCount;
  const seconds =
    estimate?.({ jobType: "comfy_run", preset: form.preset, generates }, runs) ?? null;
  const shownScope = generates ? destinationScope : scope;

  return (
    <GuardedDialog
      confirmDisabled={busy || !ready || !form.preset || nothingToEdit || comfyBlocks}
      unsavedChanges={
        form.changed ||
        overwrite !== initialSettings.overwrite_candidates ||
        countText !== String(initialSettings.count) ||
        namePrefix !== initialSettings.name_prefix ||
        captionFromPrompt !== initialSettings.caption_from_prompt
      }
      scope={{ ...shownScope, estimate: estimateLabel(seconds) }}
      icon={jobTypeIconFor("comfy_run")}
      title={jobTypeLabelFor("comfy_run")}
      description={
        generates ? (
          <>
            Adds each result as a new file, <strong>{shownPrefix}_0001</strong> onwards. Nothing is
            replaced.
          </>
        ) : (
          <>
            Runs each file through the workflow and writes the result as a{" "}
            <strong>candidate</strong> in the <strong>staging</strong> subfolder, for you to accept
            or reject.
          </>
        )
      }
      panelClassName="comfy-run-dialog"
      busy={busy}
      onConfirm={handleConfirm}
      onClose={onCancel}
      describedById={error ? errorId : undefined}
      footer={
        <ComfyJobFooter
          presets={form.state}
          confirmLabel={confirmLabel ?? "Start workflow"}
          onCancel={onCancel}
        />
      }
    >
      <ComfyPresetFields
        form={form}
        embedded={embedded}
        busy={busy}
        onEdited={edited}
        problem={
          error && (
            <p id={errorId} className="dialog__error comfy-preset-layout__error" role="alert">
              {error}
            </p>
          )
        }
        modeControl={
          <SegmentedControl
            label="What the run does"
            value={form.mode}
            options={modeOptions(form.canEdit, form.canGenerate)}
            size="sm"
            stretch
            disabled={busy}
            onChange={(mode) => {
              form.chooseMode(mode);
              edited();
            }}
          />
        }
        startFile={
          form.startKind && (
            <>
              <span className="field__label">Start {form.startKind} (optional)</span>
              <StartFilePicker
                kind={form.startKind}
                value={form.startPath}
                items={folderItems}
                disabled={busy}
                onChange={(path) => {
                  form.chooseStartPath(path);
                  edited();
                }}
              />
            </>
          )
        }
        promptTokens={generates ? undefined : EDIT_PROMPT_TOKENS}
        promptHint={
          !generates && (
            <>
              <code>{COMFY_CAPTION_TOKEN}</code> in the prompt is replaced by each file's caption.
            </>
          )
        }
        promptLabelEnd={
          generates && (
            <Checkbox
              className="comfy-run-dialog__caption"
              label="Save as caption"
              checked={captionFromPrompt && !form.promptBlocked}
              disabled={busy || form.promptBlocked}
              onChange={(checked) => {
                setCaptionFromPrompt(checked);
                edited();
              }}
            />
          )
        }
      >
        {generates ? (
          <div className="field-row comfy-run-dialog__output">
            <Field label="Generations">
              {(control) => (
                <TextInput
                  {...control}
                  type="number"
                  min={1}
                  max={MAX_COMFY_GENERATE_COUNT}
                  step={1}
                  value={countText}
                  onChange={(event) => {
                    setCountText(event.target.value);
                    edited();
                  }}
                  autoComplete="off"
                  disabled={busy}
                />
              )}
            </Field>
            <Field label="File name prefix">
              {(control) => (
                <TextInput
                  {...control}
                  value={namePrefix}
                  maxLength={MAX_COMFY_GENERATE_PREFIX_LENGTH}
                  onChange={(event) => {
                    setNamePrefix(event.target.value);
                    edited();
                  }}
                  placeholder={defaultPrefix || "Preset name"}
                  spellCheck={false}
                  autoComplete="off"
                  disabled={busy}
                />
              )}
            </Field>
          </div>
        ) : (
          <Checkbox
            label={
              <>
                Replace candidates already waiting in <strong>staging</strong>
              </>
            }
            checked={overwrite}
            disabled={busy}
            onChange={(checked) => {
              setOverwrite(checked);
              edited();
            }}
          />
        )}
      </ComfyPresetFields>
    </GuardedDialog>
  );
}
