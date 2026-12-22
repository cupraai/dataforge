import { useDeferredValue, useId, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { previewCaptionEdits } from "@/features/automation/api/jobs";
import { visionModelLabel, type VisionLlmInfo } from "@/features/automation/api/visionLlm";
import { SavedSnippetMenu } from "@/features/automation/components/SavedSnippetMenu";
import { SyspromptPlacementMenu } from "@/features/automation/components/SyspromptPlacementMenu";
import {
  JobBeforeAfterTable,
  JobNotice,
} from "@/features/automation/components/jobSheet/JobSheetPrimitives";
import { appendSnippet } from "@/features/automation/lib/appendSnippet";
import {
  formatRenameTarget,
  renamePreviewOrder,
  type JobDraftMap,
} from "@/features/automation/lib/jobSheetRegistry";
import {
  THINKING_LABELS,
  UNKNOWN_THINKING_CHOICES,
  supportedThinking,
} from "@/features/automation/lib/thinking";
import { folderKey } from "@/features/folder/lib/folderPath";
import { saveCaption } from "@/features/gallery/api/captions";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { mediaCacheKey } from "@/features/gallery/lib/thumbnail";
import type { InstructionKind } from "@/shared/api/folderInstructions";
import { formatApiError } from "@/shared/api/http";
import {
  CAPTION_BACKUP_DIR_NAME,
  CAPTION_RULES_FILENAME,
  MAX_QUALITY_CLIP_SECONDS,
  MAX_QUALITY_RESOLUTION,
  MIN_QUALITY_RESOLUTION,
  SYSPROMPT_FILENAME,
  VIDEO_FRAME_RATES,
} from "@/shared/constants";
import {
  iconArchiveRestore,
  iconColumns2,
  iconFileText,
  iconInfo,
  iconRefresh,
  iconRows3,
  iconSparkles,
} from "@/shared/icons";
import { diffCaptionWords } from "@/shared/lib/captionWordDiff";
import { classNames } from "@/shared/lib/classNames";
import { formatCount } from "@/shared/lib/format";
import { isJsonCaption, readableJson } from "@/shared/lib/jsonCaption";
import { readStored, writeStored } from "@/shared/lib/storage";
import type {
  CaptionBackupCompareSample,
  CaptionFormat,
  CaptionReplaceMode,
  DuplicateThreshold,
  EditCaptionsPreviewResponse,
  GalleryItem,
  ReplaceCaptionsPreviewResponse,
  RestoreCaptionsPreviewResponse,
  Thinking,
  VideoFrameRate,
} from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { CaptionDiffView, type CaptionDiffLayout } from "@/shared/ui/CaptionWordDiff";
import { Checkbox } from "@/shared/ui/Checkbox";
import { Field, TextArea, TextInput } from "@/shared/ui/Field";
import { NumberField } from "@/shared/ui/NumberField";
import { RadioTileGroup, type RadioTileOption } from "@/shared/ui/RadioTileGroup";
import { SearchInput } from "@/shared/ui/SearchInput";
import { SegmentedControl, type SegmentOption } from "@/shared/ui/SegmentedControl";

const CAPTION_FORMAT_OPTIONS: readonly SegmentOption<CaptionFormat>[] = [
  { value: "text", label: "Prose" },
  { value: "ideogram", label: "Ideogram 4 JSON" },
];

const REPLACE_MODE_OPTIONS: readonly SegmentOption<CaptionReplaceMode>[] = [
  { value: "replace", label: "Replace" },
  { value: "prepend", label: "Add prefix" },
  { value: "append", label: "Add suffix" },
];

const DUPLICATE_OPTIONS: readonly RadioTileOption<DuplicateThreshold>[] = [
  { value: "exact", title: "Exact", description: "Only files that look identical." },
  { value: "near", title: "Near", description: "Crops, re-encodes, and small edits." },
  { value: "loose", title: "Loose", description: "Anything similar. Expect false matches." },
];

const FPS_OPTIONS: readonly SegmentOption<VideoFrameRate>[] = VIDEO_FRAME_RATES.map((fps) => ({
  value: fps,
  label: `${fps} fps`,
}));

const RESTORE_LAYOUT_KEY = "restore-captions-diff-layout";

function formatBackupStamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* ---------- Shared sub-controls ---------- */

function CaptionFormatField({
  value,
  disabled,
  onChange,
}: {
  value: CaptionFormat;
  disabled?: boolean;
  onChange: (value: CaptionFormat) => void;
}) {
  const labelId = useId();
  return (
    <div className="field">
      <span id={labelId} className="field__label">
        Format
      </span>
      <SegmentedControl
        labelledBy={labelId}
        value={value}
        options={CAPTION_FORMAT_OPTIONS}
        stretch
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

function ThinkingControls({
  thinking,
  preserveThinking,
  visionInfo,
  visionReady,
  disabled,
  onChangeThinking,
  onChangePreserve,
}: {
  thinking: Thinking;
  preserveThinking: boolean;
  visionInfo: VisionLlmInfo | null;
  visionReady: boolean;
  disabled?: boolean;
  onChangeThinking: (thinking: Thinking) => void;
  onChangePreserve: (preserve: boolean) => void;
}) {
  const labelId = useId();
  const choices = visionInfo?.thinkingChoices ?? UNKNOWN_THINKING_CHOICES;
  const effective = supportedThinking(thinking, choices);
  const modelName = visionInfo ? visionModelLabel(visionInfo) : "";

  return (
    <>
      <div className="field">
        <div className="field__label-row">
          <span id={labelId} className="field__label">
            Thinking
          </span>
          {modelName && <span className="job-form__model-name">{modelName}</span>}
        </div>
        {!visionReady ? (
          <div
            className="thinking-choice__loading skeleton-shimmer"
            role="status"
            aria-label="Loading the model's thinking choices..."
          />
        ) : (
          <SegmentedControl
            labelledBy={labelId}
            value={effective}
            options={choices.map((choice) => ({ value: choice, label: THINKING_LABELS[choice] }))}
            stretch
            disabled={disabled || choices.length === 1}
            onChange={onChangeThinking}
          />
        )}
      </div>
      <Checkbox
        variant="switch"
        label="Preserve thinking"
        hint="Keeps earlier reasoning in the prompt."
        checked={preserveThinking && effective !== "off"}
        disabled={disabled || effective === "off"}
        onChange={onChangePreserve}
      />
    </>
  );
}

/* ---------- 1. Auto-caption ---------- */

export function AutoCaptionForm({
  value,
  onChange,
  visionInfo,
  visionReady,
  syspromptReady,
  syspromptPath,
  editingStep,
  disabled,
  onOpenInstructions,
}: {
  value: JobDraftMap["auto_caption"];
  onChange: (patch: Partial<JobDraftMap["auto_caption"]>) => void;
  visionInfo: VisionLlmInfo | null;
  visionReady: boolean;
  syspromptReady: boolean;
  syspromptPath?: string | null;
  editingStep?: boolean;
  disabled?: boolean;
  onOpenInstructions?: (kind: InstructionKind) => void;
}) {
  const ideogram = value.caption_format === "ideogram";
  return (
    <>
      <CaptionFormatField
        value={value.caption_format}
        disabled={disabled}
        onChange={(caption_format) => onChange({ caption_format })}
      />
      <ThinkingControls
        thinking={value.thinking}
        preserveThinking={value.preserve_thinking}
        visionInfo={visionInfo}
        visionReady={visionReady}
        disabled={disabled}
        onChangeThinking={(thinking) => onChange({ thinking })}
        onChangePreserve={(preserve_thinking) => onChange({ preserve_thinking })}
      />
      <Checkbox
        variant="switch"
        label="Caption audio"
        hint="Describes what is heard as well as what is seen. Needs a model with audio support."
        checked={value.caption_audio && !ideogram}
        disabled={disabled || ideogram}
        onChange={(caption_audio) => onChange({ caption_audio })}
      />
      {!editingStep && (
        <JobNotice
          icon={iconFileText}
          tone={syspromptReady ? "default" : "attn"}
          title={
            syspromptReady
              ? "Uses this folder's system prompt"
              : `No ${SYSPROMPT_FILENAME} applies to this folder yet`
          }
          actions={
            onOpenInstructions ? (
              <Button size="xs" onClick={() => onOpenInstructions("sysprompt")}>
                Open
              </Button>
            ) : undefined
          }
        >
          {syspromptReady && syspromptPath ? syspromptPath : undefined}
        </JobNotice>
      )}
    </>
  );
}

export function AutoCaptionSample({ activeItems }: { activeItems: readonly GalleryItem[] }) {
  const pics = activeItems.filter((item) => item.media_type !== "audio").slice(0, 4);
  const draftItem = activeItems.find((item) => item.has_description && item.description?.trim());
  if (pics.length === 0 && !draftItem) return null;
  return (
    <>
      {pics.length > 0 && (
        <div className="job-pics">
          {pics.map((item) => (
            <figure key={item.path} className="job-pics__item">
              <img
                src={optionalThumbnailUrl(
                  item.path,
                  240,
                  mediaCacheKey(item.modified_at, item.size),
                )}
                alt={item.name}
                loading="lazy"
              />
            </figure>
          ))}
        </div>
      )}
      {draftItem?.description && (
        <p className="job-sample-note">
          Drafts are used as a starting point: &ldquo;{draftItem.description.trim()}&rdquo;
        </p>
      )}
    </>
  );
}

/* ---------- 2. Set captions ---------- */

export function SetCaptionsForm({
  value,
  onChange,
  disabled,
}: {
  value: JobDraftMap["set_captions"];
  onChange: (patch: Partial<JobDraftMap["set_captions"]>) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <CaptionFormatField
        value={value.caption_format}
        disabled={disabled}
        onChange={(caption_format) => onChange({ caption_format })}
      />
      <Field label="Caption text">
        {(control) => (
          <TextArea
            {...control}
            rows={4}
            value={value.caption}
            disabled={disabled}
            placeholder="e.g. a scenic mountain landscape at sunset"
            onChange={(event) => onChange({ caption: event.target.value })}
          />
        )}
      </Field>
      <Checkbox
        label="Overwrite existing captions"
        hint="Asked every time, never remembered."
        checked={Boolean(value.overwrite)}
        disabled={disabled}
        onChange={(overwrite) => onChange({ overwrite })}
      />
    </>
  );
}

/* ---------- 3. Find & replace ---------- */

export function ReplaceCaptionsForm({
  value,
  onChange,
  previewError,
  disabled,
}: {
  value: JobDraftMap["replace_captions"];
  onChange: (patch: Partial<JobDraftMap["replace_captions"]>) => void;
  previewError?: string | null;
  disabled?: boolean;
}) {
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
          error={previewError ?? undefined}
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
  preview,
}: {
  preview: ReplaceCaptionsPreviewResponse | undefined;
}) {
  if (!preview || preview.error || preview.samples.length === 0) return null;
  const remaining = Math.max(0, preview.matched - preview.samples.length);
  return (
    <div className="job-diffs">
      {preview.samples.map((sample) => {
        const json = isJsonCaption(sample.before, null) || isJsonCaption(sample.after, null);
        const before = json ? readableJson(sample.before) : sample.before;
        const after = json ? readableJson(sample.after) : sample.after;
        return (
          <div key={sample.name} className="job-diff-row">
            <b className="job-diff-row__name">{sample.name}</b>
            <CaptionDiffView segments={diffCaptionWords(before, after)} json={json} />
          </div>
        );
      })}
      {remaining > 0 && <p className="job-sample-note">and {formatCount(remaining)} more...</p>}
    </div>
  );
}

/* ---------- 4. Edit captions ---------- */

export function EditCaptionsForm({
  value,
  onChange,
  folderPath,
  visionInfo,
  visionReady,
  editingStep,
  disabled,
}: {
  value: JobDraftMap["edit_captions"];
  onChange: (patch: Partial<JobDraftMap["edit_captions"]>) => void;
  folderPath: string;
  visionInfo: VisionLlmInfo | null;
  visionReady: boolean;
  editingStep?: boolean;
  disabled?: boolean;
}) {
  return (
    <>
      <Field
        label="Instruction"
        labelEnd={
          <div className="job-form__label-tools">
            <SavedSnippetMenu
              book="instructions"
              text={value.instruction}
              disabled={disabled}
              onInsert={(snippet) =>
                onChange({ instruction: appendSnippet(value.instruction, snippet) })
              }
            />
            <SyspromptPlacementMenu
              value={value.sysprompt_placement}
              folderPath={folderPath}
              editingStep={editingStep}
              disabled={disabled}
              onChange={(sysprompt_placement) => onChange({ sysprompt_placement })}
            />
          </div>
        }
      >
        {(control) => (
          <TextArea
            {...control}
            rows={4}
            value={value.instruction}
            disabled={disabled}
            placeholder="e.g. Rewrite each caption in present tense"
            onChange={(event) => onChange({ instruction: event.target.value })}
          />
        )}
      </Field>
      <ThinkingControls
        thinking={value.thinking}
        preserveThinking={value.preserve_thinking}
        visionInfo={visionInfo}
        visionReady={visionReady}
        disabled={disabled}
        onChangeThinking={(thinking) => onChange({ thinking })}
        onChangePreserve={(preserve_thinking) => onChange({ preserve_thinking })}
      />
      <Checkbox
        variant="switch"
        label="Send media"
        hint="Edits can check what the media shows."
        checked={value.vision}
        disabled={disabled}
        onChange={(vision) => onChange({ vision })}
      />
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

export function EditCaptionsDryRunSample({
  folderPath,
  paths,
  value,
  visionReady,
  visionUnreachable,
  disabled,
}: {
  folderPath: string;
  paths: string[] | undefined;
  value: JobDraftMap["edit_captions"];
  visionReady: boolean;
  visionUnreachable: boolean;
  disabled?: boolean;
}) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<EditCaptionsPreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canRun =
    !disabled &&
    !running &&
    visionReady &&
    !visionUnreachable &&
    Boolean(value.instruction.trim()) &&
    Boolean(folderPath);

  const runDryRun = async () => {
    if (!canRun) return;
    setRunning(true);
    setError(null);
    try {
      const response = await previewCaptionEdits(folderPath, {
        paths,
        thinking: value.thinking,
        preserve_thinking: value.preserve_thinking,
        instruction: value.instruction.trim(),
        vision: value.vision,
        sysprompt_placement: value.sysprompt_placement,
      });
      setResult(response);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="job-dry-run">
      <div className="job-dry-run__head">
        <p className="job-sample-note">
          Rewrites up to three captions with these settings. Nothing is written.
        </p>
        <Button
          size="xs"
          icon={iconSparkles}
          busy={running}
          busyLabel="Running..."
          disabled={!canRun}
          onClick={() => void runDryRun()}
        >
          {result ? "Dry run again" : "Dry run"}
        </Button>
      </div>
      {error && (
        <p className="field__hint field__hint--error" role="alert">
          {error}
        </p>
      )}
      {result && result.samples.length > 0 && (
        <div className="job-diffs">
          {result.samples.map((sample) => {
            const afterText = sample.after ?? "";
            const json = isJsonCaption(sample.before, null) || isJsonCaption(afterText, null);
            const before = json ? readableJson(sample.before) : sample.before;
            const after = json ? readableJson(afterText) : afterText;
            return (
              <div key={sample.name} className="job-diff-row">
                <b className="job-diff-row__name">{sample.name}</b>
                {sample.error ? (
                  <p className="field__hint field__hint--error">{sample.error}</p>
                ) : (
                  <CaptionDiffView segments={diffCaptionWords(before, after)} json={json} />
                )}
              </div>
            );
          })}
        </div>
      )}
      {result && result.samples.length === 0 && (
        <p className="job-sample-note">No readable captions to preview.</p>
      )}
    </div>
  );
}

/* ---------- 5. Lint captions ---------- */

export function CheckCaptionRulesForm({
  rulesReady,
  rulesText,
  rulesPath,
  editingStep,
  onOpenInstructions,
}: {
  rulesReady: boolean;
  rulesText?: string | null;
  rulesPath?: string | null;
  editingStep?: boolean;
  onOpenInstructions?: (kind: InstructionKind) => void;
}) {
  if (editingStep) {
    return (
      <p className="job-form__empty-note">
        Uses each run folder&apos;s {CAPTION_RULES_FILENAME} file. This job has no options.
      </p>
    );
  }
  if (!rulesReady) {
    return (
      <JobNotice
        icon={iconFileText}
        tone="attn"
        title={`No ${CAPTION_RULES_FILENAME} applies to this folder yet`}
        actions={
          onOpenInstructions ? (
            <Button size="xs" onClick={() => onOpenInstructions("caption_rules")}>
              Edit rules
            </Button>
          ) : undefined
        }
      >
        Add caption rules in Instructions before running Lint captions.
      </JobNotice>
    );
  }
  return (
    <div className="field">
      <div className="field__label-row">
        <span className="field__label">Rules in this folder</span>
        {onOpenInstructions && (
          <Button size="xs" variant="text" onClick={() => onOpenInstructions("caption_rules")}>
            Edit rules
          </Button>
        )}
      </div>
      {rulesText ? (
        <pre className="job-code">{rulesText}</pre>
      ) : (
        <JobNotice icon={iconFileText} title={`Uses ${rulesPath ?? CAPTION_RULES_FILENAME}`} />
      )}
    </div>
  );
}

/* ---------- 6. Verify captions ---------- */

export function VerifyCaptionsForm({
  value,
  onChange,
  folderPath,
  visionInfo,
  visionReady,
  editingStep,
  disabled,
}: {
  value: JobDraftMap["verify_captions"];
  onChange: (patch: Partial<JobDraftMap["verify_captions"]>) => void;
  folderPath: string;
  visionInfo: VisionLlmInfo | null;
  visionReady: boolean;
  editingStep?: boolean;
  disabled?: boolean;
}) {
  return (
    <>
      <Field
        label="Instruction"
        hint="Optional facts about the dataset for the checker."
        labelEnd={
          <div className="job-form__label-tools">
            <SavedSnippetMenu
              book="verify_instructions"
              text={value.instruction}
              disabled={disabled}
              onInsert={(snippet) =>
                onChange({ instruction: appendSnippet(value.instruction, snippet) })
              }
            />
            <SyspromptPlacementMenu
              value={value.sysprompt_placement}
              folderPath={folderPath}
              editingStep={editingStep}
              disabled={disabled}
              onChange={(sysprompt_placement) => onChange({ sysprompt_placement })}
            />
          </div>
        }
      >
        {(control) => (
          <TextArea
            {...control}
            rows={3}
            value={value.instruction}
            disabled={disabled}
            placeholder="e.g. typical poses or recurring subjects"
            onChange={(event) => onChange({ instruction: event.target.value })}
          />
        )}
      </Field>
      <ThinkingControls
        thinking={value.thinking}
        preserveThinking={value.preserve_thinking}
        visionInfo={visionInfo}
        visionReady={visionReady}
        disabled={disabled}
        onChangeThinking={(thinking) => onChange({ thinking })}
        onChangePreserve={(preserve_thinking) => onChange({ preserve_thinking })}
      />
    </>
  );
}

/* ---------- 7. Find duplicates ---------- */

export function FindDuplicatesForm({
  value,
  onChange,
  disabled,
}: {
  value: JobDraftMap["find_duplicates"];
  onChange: (patch: Partial<JobDraftMap["find_duplicates"]>) => void;
  disabled?: boolean;
}) {
  return (
    <RadioTileGroup
      label="How alike"
      value={value.threshold}
      options={DUPLICATE_OPTIONS}
      disabled={disabled}
      onChange={(threshold) => onChange({ threshold })}
    />
  );
}

/* ---------- 8. Check quality ---------- */

export function CheckQualityForm({
  value,
  onChange,
  disabled,
}: {
  value: JobDraftMap["check_quality"];
  onChange: (patch: Partial<JobDraftMap["check_quality"]>) => void;
  disabled?: boolean;
}) {
  const fpsLabelId = useId();
  return (
    <>
      <div className="job-form__group">
        <div className="job-form__cols">
          <NumberField
            above
            label="Image resolution"
            unit="px"
            min={MIN_QUALITY_RESOLUTION}
            max={MAX_QUALITY_RESOLUTION}
            step={64}
            value={value.resolution}
            disabled={disabled}
            onChange={(resolution) => onChange({ resolution: resolution ?? 1024 })}
          />
          <NumberField
            above
            label="Video resolution"
            unit="px"
            min={MIN_QUALITY_RESOLUTION}
            max={MAX_QUALITY_RESOLUTION}
            step={64}
            value={value.video_resolution}
            disabled={disabled}
            onChange={(video_resolution) => onChange({ video_resolution: video_resolution ?? 512 })}
          />
        </div>
        <p className="field__hint">
          The resolution you train at. AI-Toolkit never enlarges, so a smaller file trains smaller.
        </p>
      </div>

      <div className="job-form__group">
        <div className="job-form__cols">
          <NumberField
            above
            label="Shortest clip"
            unit="s"
            min={0}
            max={MAX_QUALITY_CLIP_SECONDS}
            step={0.5}
            value={value.min_seconds}
            disabled={disabled}
            onChange={(min_seconds) => onChange({ min_seconds: min_seconds ?? 0 })}
          />
          <NumberField
            above
            label="Longest clip"
            unit="s"
            min={0.5}
            max={MAX_QUALITY_CLIP_SECONDS}
            step={0.5}
            value={value.max_seconds}
            disabled={disabled}
            onChange={(max_seconds) => onChange({ max_seconds: max_seconds ?? 10 })}
          />
        </div>
        <p className="field__hint">With auto frame count each clip trains at its real length.</p>
      </div>

      <div className="field">
        <span id={fpsLabelId} className="field__label">
          Training frame rate
        </span>
        <SegmentedControl
          labelledBy={fpsLabelId}
          value={value.fps}
          options={FPS_OPTIONS}
          stretch
          disabled={disabled}
          onChange={(fps) => onChange({ fps })}
        />
      </div>
    </>
  );
}

/* ---------- 9. Rename ---------- */

export function BatchRenameForm({
  value,
  onChange,
  itemCount,
  disabled,
}: {
  value: JobDraftMap["batch_rename"];
  onChange: (patch: Partial<JobDraftMap["batch_rename"]>) => void;
  itemCount: number;
  disabled?: boolean;
}) {
  const sampleCount = Math.max(itemCount, 1);
  const first = formatRenameTarget(value.stem, value.start_number, 0, sampleCount, "photo.png");
  const last = formatRenameTarget(
    value.stem,
    value.start_number,
    sampleCount - 1,
    sampleCount,
    "photo.png",
  );
  return (
    <div className="job-form__group">
      <div className="job-form__cols">
        <Field label="Name stem">
          {(control) => (
            <TextInput
              {...control}
              value={value.stem}
              disabled={disabled}
              spellCheck={false}
              placeholder="e.g. mountain"
              onChange={(event) => onChange({ stem: event.target.value })}
            />
          )}
        </Field>
        <NumberField
          above
          label="Start number"
          min={0}
          step={1}
          value={value.start_number}
          disabled={disabled}
          onChange={(start_number) => onChange({ start_number: start_number ?? 1 })}
        />
      </div>
      <p className="field__hint">
        Example: <code>{first}</code>
        {sampleCount > 1 && (
          <>
            {" "}
            to <code>{last}</code>
          </>
        )}
      </p>
    </div>
  );
}

export function BatchRenameSample({
  activeItems,
  value,
}: {
  activeItems: readonly GalleryItem[];
  value: JobDraftMap["batch_rename"];
}) {
  const ordered = useMemo(() => renamePreviewOrder(activeItems), [activeItems]);
  if (ordered.length === 0) return null;
  const rows = ordered.slice(0, 7).map((item, index) => ({
    key: item.path,
    before: item.name,
    after: formatRenameTarget(value.stem, value.start_number, index, ordered.length, item.name),
  }));
  return <JobBeforeAfterTable rows={rows} />;
}

/* ---------- 10. Strip metadata ---------- */

export function StripMetadataForm() {
  return (
    <>
      <JobNotice icon={iconInfo} title="Kept">
        Color profile, pixel density and every audio and video stream.
      </JobNotice>
      <p className="job-form__empty-note">This job has no options.</p>
    </>
  );
}

/* ---------- 11. Backup captions ---------- */

export function BackupCaptionsForm({
  hasCaptionBackup,
  backupPreview,
  editingStep,
}: {
  hasCaptionBackup: boolean;
  backupPreview: RestoreCaptionsPreviewResponse | undefined;
  editingStep?: boolean;
}) {
  const stamp = formatBackupStamp(backupPreview?.updated_at);
  return (
    <>
      {!editingStep &&
        (hasCaptionBackup ? (
          <JobNotice title={stamp ? `Last backup: ${stamp}` : "Existing backup in .backup/"}>
            {backupPreview
              ? `${formatCount(backupPreview.total)} ${backupPreview.total === 1 ? "caption" : "captions"}.`
              : "Older backup copies will be replaced."}
          </JobNotice>
        ) : (
          <JobNotice title="No backup yet">
            Copies every caption file into {CAPTION_BACKUP_DIR_NAME}/.
          </JobNotice>
        ))}
      <p className="job-form__empty-note">This job has no options.</p>
    </>
  );
}

/* ---------- 12. Restore captions ---------- */

export function RestoreCaptionsForm({
  hasCaptionBackup,
  preview,
  editingStep,
}: {
  hasCaptionBackup: boolean;
  preview: RestoreCaptionsPreviewResponse | undefined;
  editingStep?: boolean;
}) {
  if (editingStep) {
    return (
      <p className="job-form__empty-note">
        Restores captions from each run folder&apos;s {CAPTION_BACKUP_DIR_NAME}/ directory. This job
        has no options.
      </p>
    );
  }
  const stamp = formatBackupStamp(preview?.updated_at);
  if (!hasCaptionBackup) {
    return (
      <JobNotice tone="attn" title="No backup yet">
        Run Backup captions to make one.
      </JobNotice>
    );
  }
  return (
    <JobNotice title={stamp ? `Backup of ${stamp}` : "Backup ready"}>
      {preview ? `${formatCount(preview.total)} captions. ` : ""}
      Files whose media is gone are skipped. The backup is kept.
    </JobNotice>
  );
}

type RestoreKindFilter = "all" | "changed" | "new" | "unreadable";

function sampleKind(sample: CaptionBackupCompareSample): "changed" | "new" | "unreadable" {
  if (sample.error) return "unreadable";
  return sample.current === null ? "new" : "changed";
}

export function RestoreCaptionsSample({
  folderPath,
  preview,
  loading,
  error,
  canRestoreOne,
  onRetry,
  onRestoredOne,
}: {
  folderPath: string;
  preview: RestoreCaptionsPreviewResponse | undefined;
  loading: boolean;
  error: string | null;
  canRestoreOne: boolean;
  onRetry: () => void;
  onRestoredOne: () => void;
}) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [kindFilter, setKindFilter] = useState<RestoreKindFilter>("all");
  const [layout, setLayout] = useState<CaptionDiffLayout>(() =>
    readStored(RESTORE_LAYOUT_KEY) === "split" ? "split" : "inline",
  );
  const [restoringPath, setRestoringPath] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  const samples = useMemo(() => preview?.samples ?? [], [preview]);
  const counts = useMemo(() => {
    const tally = { changed: 0, new: 0, unreadable: 0 };
    for (const sample of samples) tally[sampleKind(sample)] += 1;
    return tally;
  }, [samples]);

  const effectiveFilter = kindFilter !== "all" && counts[kindFilter] === 0 ? "all" : kindFilter;

  const filtered = useMemo(() => {
    const needle = deferredQuery.trim().toLowerCase();
    return samples.filter((sample) => {
      if (effectiveFilter !== "all" && sampleKind(sample) !== effectiveFilter) return false;
      if (!needle) return true;
      const text = `${sample.name} ${sample.current ?? ""} ${sample.backup}`.toLowerCase();
      return text.includes(needle);
    });
  }, [deferredQuery, effectiveFilter, samples]);

  const handleRestoreOne = async (sample: CaptionBackupCompareSample) => {
    if (!canRestoreOne || restoringPath || sample.error) return;
    setRestoringPath(sample.path);
    setRowError(null);
    try {
      await saveCaption(sample.path, sample.backup, { baseRevision: sample.revision ?? null });
      await queryClient.invalidateQueries({ queryKey: ["folder", folderKey(folderPath)] });
      onRestoredOne();
    } catch (err) {
      setRowError(formatApiError(err));
    } finally {
      setRestoringPath(null);
    }
  };

  if (loading && !preview) {
    return <p className="job-sample-note">Checking backup differences...</p>;
  }
  if (error) {
    return (
      <div className="job-dry-run">
        <p className="field__hint field__hint--error" role="alert">
          {error}
        </p>
        <Button size="xs" icon={iconRefresh} onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  if (samples.length === 0) return null;

  return (
    <div className="job-restore-list">
      <div className="job-restore-list__bar">
        <SearchInput
          label="Filter by file or caption"
          placeholder="Filter by file or caption"
          value={query}
          onChange={setQuery}
        />
        <SegmentedControl
          label="Diff layout"
          size="sm"
          value={layout}
          options={[
            { value: "inline", label: "Inline", icon: iconRows3 },
            { value: "split", label: "Split", icon: iconColumns2 },
          ]}
          onChange={(next) => {
            setLayout(next);
            writeStored(RESTORE_LAYOUT_KEY, next);
          }}
        />
      </div>

      {(counts.changed > 0 || counts.new > 0 || counts.unreadable > 0) && (
        <div className="job-restore-list__kinds" role="radiogroup" aria-label="Show">
          {(
            [
              ["all", "All", samples.length],
              ["changed", "Changed", counts.changed],
              ["new", "New", counts.new],
              ["unreadable", "Unreadable", counts.unreadable],
            ] as const
          )
            .filter(([key, , count]) => key === "all" || count > 0)
            .map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={effectiveFilter === key}
                className={classNames(
                  "job-restore-list__chip",
                  effectiveFilter === key && "job-restore-list__chip--active",
                )}
                onClick={() => setKindFilter(key)}
              >
                {label} <span>{formatCount(count)}</span>
              </button>
            ))}
        </div>
      )}

      <p className="job-sample-note">
        {filtered.length === samples.length
          ? `${formatCount(samples.length)} ${samples.length === 1 ? "caption differs" : "captions differ"} from the backup.`
          : `Showing ${formatCount(filtered.length)} of ${formatCount(samples.length)}.`}
      </p>

      {rowError && (
        <p className="field__hint field__hint--error" role="alert">
          {rowError}
        </p>
      )}

      <div className="job-diffs">
        {filtered.map((sample) => {
          const json =
            isJsonCaption(sample.current ?? "", null) || isJsonCaption(sample.backup, null);
          const before = json ? readableJson(sample.current ?? "") : (sample.current ?? "");
          const after = json ? readableJson(sample.backup) : sample.backup;
          return (
            <div key={sample.path} className="job-diff-row">
              <div className="job-diff-row__head">
                <b className="job-diff-row__name">{sample.name}</b>
                {canRestoreOne && !sample.error && (
                  <Button
                    size="xs"
                    variant="text"
                    icon={iconArchiveRestore}
                    busy={restoringPath === sample.path}
                    disabled={restoringPath !== null}
                    onClick={() => void handleRestoreOne(sample)}
                  >
                    Restore
                  </Button>
                )}
              </div>
              {sample.error ? (
                <p className="field__hint field__hint--error">{sample.error}</p>
              ) : (
                <CaptionDiffView
                  segments={diffCaptionWords(before, after)}
                  layout={layout}
                  emptySideLabel="No caption"
                  json={json}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
