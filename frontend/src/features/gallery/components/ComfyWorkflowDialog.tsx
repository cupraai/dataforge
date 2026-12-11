import { Button } from "@/shared/ui/Button";
import { Fragment, useMemo, useState } from "react";
import type { EmbeddedGenerateWorkflow } from "@/features/automation/types";
import { fetchComfyEditorWorkflow } from "@/features/gallery/api/captions";
import { ComfyWorkflowMap } from "@/features/gallery/components/ComfyWorkflowMap";
import {
  branchPassInfo,
  PASS_NOT_RUN,
  passList,
  splitLora,
} from "@/features/gallery/lib/comfyWorkflow";
import { useComfyWorkflowPrompts } from "@/features/gallery/hooks/useComfyWorkflowPrompts";
import { useCopyFeedback } from "@/shared/hooks/useCopyFeedback";
import { iconComfyUi, iconCopy, iconLoader2 } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { isJsonCaption, readableJson } from "@/shared/lib/jsonCaption";
import type {
  ComfyMatchProperty,
  ComfyOutputBranch,
  ComfyParameter,
  ComfyPromptText,
  ComfySharedSettings,
} from "@/shared/types";
import { CaptionEditor } from "@/shared/ui/CaptionEditor";
import { IconButton } from "@/shared/ui/IconButton";
import { Dialog } from "@/shared/ui/Dialog";
import { scrollBehavior } from "@/shared/lib/motion";
import { Icon } from "@/shared/ui/Icon";
import { useChanged } from "@/shared/hooks/useChanged";
import { Tooltip } from "@/shared/ui/Tooltip";

interface ComfyWorkflowDialogProps {
  mediaPath: string;
  mediaName: string;
  onClose: () => void;
  /** Offered for an output that runs without a source file; this dialog closes first. */
  onGenerate?: (workflow: EmbeddedGenerateWorkflow) => void;
}

const MATCH_PROPERTY_LABELS: Record<ComfyMatchProperty, string> = {
  size: "size",
  aspect_ratio: "aspect ratio",
  length: "length",
};
// Model files get full-width rows; their names are too long for a settings tile.
const MODEL_FILE_PATTERN = /\.(safetensors|gguf|ckpt|pth?|bin|sft)$/i;

/** "a", "a and b", "a, b and c". */
function joinWords(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

function propertyWords(properties: ComfyMatchProperty[]): string[] {
  return properties.map((property) => MATCH_PROPERTY_LABELS[property]);
}

function likelyLabel(matchedBy: ComfyMatchProperty[]): string {
  return `Likely output — matched by ${joinWords(["filename", ...propertyWords(matchedBy)])}`;
}

/** For a filename match the file rules out. */
function mismatchLabel(mismatches: ComfyMatchProperty[]): string {
  const verb = mismatches.length > 1 ? "differ" : "differs";
  return `Filename matches, ${joinWords(propertyWords(mismatches))} ${verb}`;
}

function OutputIdentity({ branch }: { branch: ComfyOutputBranch }) {
  return (
    <span className="comfy-workflow-dialog__identity">
      <span>
        Node #{branch.node_id} · {branch.class_type}
      </span>
      {branch.filename && <span>Filename: {branch.filename}</span>}
      {branch.filename_prefix && <span>Filename prefix: {branch.filename_prefix}</span>}
      {!branch.filename && !branch.filename_prefix && <span>Saved name not recorded</span>}
    </span>
  );
}

function BranchList({
  branches,
  selectedId,
  matchedNodeId,
  likelyLabel,
  onSelect,
}: {
  branches: ComfyOutputBranch[];
  selectedId: string;
  matchedNodeId: string | null | undefined;
  likelyLabel: string;
  onSelect: (nodeId: string) => void;
}) {
  return (
    <div className="field comfy-workflow-dialog__outputs-field">
      <div className="field__label">
        Outputs
        <span className="comfy-workflow-dialog__outputs-count">{branches.length}</span>
      </div>
      <ul className="comfy-workflow-dialog__outputs" aria-label="Workflow outputs">
        {branches.map((branch) => (
          <li key={branch.node_id}>
            <button
              type="button"
              className={classNames(
                "comfy-workflow-dialog__output",
                branch.node_id === selectedId && "comfy-workflow-dialog__output--selected",
              )}
              onClick={() => onSelect(branch.node_id)}
              aria-current={branch.node_id === selectedId}
            >
              <span className="comfy-workflow-dialog__output-label">{branch.label}</span>
              {(branch.matches_filename || branch.is_preview) && (
                <span className="comfy-workflow-dialog__output-flags">
                  {branch.matches_filename && (
                    <span
                      className={classNames(
                        "comfy-workflow-dialog__output-flag",
                        branch.mismatches.length > 0 && "comfy-workflow-dialog__output-flag--muted",
                      )}
                    >
                      {branch.node_id === matchedNodeId
                        ? likelyLabel
                        : branch.mismatches.length > 0
                          ? mismatchLabel(branch.mismatches)
                          : "Matches filename"}
                    </span>
                  )}
                  {branch.is_preview && (
                    <span className="comfy-workflow-dialog__output-flag comfy-workflow-dialog__output-flag--muted">
                      preview
                    </span>
                  )}
                </span>
              )}
              <OutputIdentity branch={branch} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Copies the part of the workflow that leads to one output, for pasting into ComfyUI. */
function CopyWorkflowButton({ mediaPath, nodeId }: { mediaPath: string; nodeId: string }) {
  const { copyState, copyText } = useCopyFeedback();
  const [busy, setBusy] = useState(false);
  const label =
    copyState === "copied" ? "Copied!" : copyState === "error" ? "Failed!" : "Copy workflow";

  return (
    <Button
      icon={iconCopy}
      busy={busy}
      feedback={copyState}
      onClick={() => {
        setBusy(true);
        // Fetched on demand: a workflow can run to megabytes, and most opens never copy it.
        void copyText(fetchComfyEditorWorkflow(mediaPath, nodeId)).finally(() => setBusy(false));
      }}
      size="xs"
    >
      {label}
    </Button>
  );
}

const READ_ONLY = () => {};

function PromptCopyButton({ text, role }: { text: string; role: string }) {
  const { copyState, copyLabel, copyText } = useCopyFeedback();
  return (
    <IconButton
      icon={iconCopy}
      label={copyState === "idle" ? `Copy ${role} prompt` : copyLabel}
      size="2xs"
      variant="ghost"
      feedback={copyState}
      className="comfy-workflow-dialog__prompt-copy"
      onClick={() => void copyText(text)}
    />
  );
}

/** One prompt as the workflow holds it; a JSON prompt reads like the caption editor shows it. */
function PromptBox({ prompt }: { prompt: ComfyPromptText }) {
  const json = isJsonCaption(prompt.text, null);
  return (
    <div
      className={classNames(
        "comfy-workflow-dialog__prompt",
        `comfy-workflow-dialog__prompt--${prompt.role}`,
      )}
    >
      <div className="comfy-workflow-dialog__prompt-head">
        <span className="comfy-workflow-dialog__prompt-role">{prompt.role}</span>
        <span className="comfy-workflow-dialog__prompt-source">
          {prompt.node_title ?? prompt.node_id}
        </span>
        <PromptCopyButton text={prompt.text} role={prompt.role} />
      </div>
      {json ? (
        <CaptionEditor
          className="comfy-workflow-dialog__prompt-json"
          aria-label={`${prompt.role} prompt`}
          value={readableJson(prompt.text)}
          editable={false}
          focusable={false}
          json
          onChange={READ_ONLY}
        />
      ) : (
        <p className="comfy-workflow-dialog__prompt-text">{prompt.text}</p>
      )}
    </div>
  );
}

function SettingsGroups({ parameters, loras }: { parameters: ComfyParameter[]; loras: string[] }) {
  const models = parameters.filter((parameter) => MODEL_FILE_PATTERN.test(parameter.value));
  const settings = parameters.filter((parameter) => !models.includes(parameter));

  return (
    <>
      {models.length > 0 && (
        <div className="comfy-workflow-dialog__group">
          <span className="comfy-workflow-dialog__group-label">Models</span>
          <dl className="comfy-workflow-dialog__models">
            {models.map((parameter) => (
              <div key={`${parameter.label}-${parameter.value}`}>
                <dt>{parameter.label}</dt>
                <Tooltip content={parameter.value} whenTruncated>
                  <dd>{parameter.value}</dd>
                </Tooltip>
              </div>
            ))}
          </dl>
        </div>
      )}

      {loras.length > 0 && (
        <div className="comfy-workflow-dialog__group">
          <span className="comfy-workflow-dialog__group-label">LoRAs</span>
          <ul className="comfy-workflow-dialog__loras">
            {loras.map((lora) => {
              const { folder, name, strength } = splitLora(lora);
              return (
                <li key={lora} className="comfy-workflow-dialog__lora">
                  <Tooltip content={folder + name} whenTruncated>
                    <span className="comfy-workflow-dialog__lora-path">
                      {folder && (
                        <span className="comfy-workflow-dialog__lora-folder">{folder}</span>
                      )}
                      {name}
                    </span>
                  </Tooltip>
                  {strength && (
                    <span className="comfy-workflow-dialog__lora-strength">{strength}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {settings.length > 0 && (
        <div className="comfy-workflow-dialog__group">
          <span className="comfy-workflow-dialog__group-label">Settings</span>
          <dl className="comfy-workflow-dialog__parameters">
            {settings.map((parameter) => (
              <div key={`${parameter.label}-${parameter.value}`}>
                <dt>{parameter.label}</dt>
                <dd>{parameter.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </>
  );
}

/** Settings several passes read, shown before the first of them. */
function SharedSection({
  shared,
  passNumbers,
}: {
  shared: ComfySharedSettings;
  passNumbers: number[];
}) {
  const passes = passList(passNumbers);
  return (
    <section
      className="comfy-workflow-dialog__pass"
      aria-label={`Shared by ${passes.toLowerCase()}`}
    >
      <div className="comfy-workflow-dialog__pass-head">
        <span className="comfy-workflow-dialog__pass-number">{passes}</span>
        <span className="comfy-workflow-dialog__pass-label">Shared</span>
      </div>
      <SettingsGroups parameters={shared.parameters} loras={shared.loras} />
    </section>
  );
}

/**
 * One section per sampling pass, so settings that run together read together. Settings several
 * passes read sit before the first of them, one section per set of passes, so models of
 * different passes never mix. What only the way from the passes to the output reads, such as
 * the frame rate or the decoding VAE, comes last.
 */
function SamplingPasses({
  branch,
  sections,
}: {
  branch: ComfyOutputBranch;
  /** Filled with each pass's section, so the workflow map can open one. */
  sections: Map<string, HTMLElement>;
}) {
  const hasOutputSettings = branch.parameters.length > 0 || branch.loras.length > 0;
  const numbers = new Map(branch.stages.map((stage, index) => [stage.node_id, index + 1]));

  return (
    <>
      {branch.stages.map((stage, index) => {
        const notRun = PASS_NOT_RUN[stage.status];
        const hasSettings = stage.parameters.length > 0 || stage.loras.length > 0;
        return (
          <Fragment key={stage.node_id}>
            {branch.shared
              .filter((shared) => shared.passes[0] === stage.node_id)
              .map((shared) => (
                <SharedSection
                  key={shared.passes.join(",")}
                  shared={shared}
                  passNumbers={shared.passes.flatMap((nodeId) => numbers.get(nodeId) ?? [])}
                />
              ))}
            <section
              ref={(element) => {
                if (element) sections.set(stage.node_id, element);
                else sections.delete(stage.node_id);
              }}
              className={classNames(
                "comfy-workflow-dialog__pass",
                notRun && "comfy-workflow-dialog__pass--skipped",
              )}
              aria-label={`Pass ${index + 1}: ${stage.label}${notRun ? `, ${notRun.status}` : ""}`}
            >
              <div className="comfy-workflow-dialog__pass-head">
                <span className="comfy-workflow-dialog__pass-number">Pass {index + 1}</span>
                <span className="comfy-workflow-dialog__pass-label">{stage.label}</span>
                {notRun && <span className="comfy-workflow-dialog__pass-flag">{notRun.flag}</span>}
                {stage.group && (
                  <span className="comfy-workflow-dialog__pass-group">{stage.group}</span>
                )}
              </div>
              {hasSettings ? (
                <div className="comfy-workflow-dialog__pass-body">
                  <SettingsGroups parameters={stage.parameters} loras={stage.loras} />
                </div>
              ) : (
                <p className="comfy-workflow-dialog__empty">
                  {stage.status === "bypassed"
                    ? "The workflow does not record this bypassed node's settings."
                    : "No settings of its own."}
                </p>
              )}
            </section>
          </Fragment>
        );
      })}

      {hasOutputSettings && (
        <section className="comfy-workflow-dialog__pass" aria-label="Output settings">
          <div className="comfy-workflow-dialog__pass-head">
            <span className="comfy-workflow-dialog__pass-label">Output</span>
            <span className="comfy-workflow-dialog__pass-group">Read after sampling</span>
          </div>
          <SettingsGroups parameters={branch.parameters} loras={branch.loras} />
        </section>
      )}
    </>
  );
}

function BranchDetails({
  branch,
  matchedNodeId,
  likelyLabel,
  onlyOutput,
  mediaPath,
  canCopyWorkflow,
  onGenerate,
}: {
  branch: ComfyOutputBranch;
  matchedNodeId: string | null | undefined;
  likelyLabel: string;
  onlyOutput: boolean;
  mediaPath: string;
  canCopyWorkflow: boolean;
  /** Set only when this output can run as a generation. */
  onGenerate?: () => void;
}) {
  // Filled by the sections' ref callbacks; stable for the dialog's lifetime.
  const [sections] = useState(() => new Map<string, HTMLElement>());
  const { passNumbers, passSettings } = useMemo(() => branchPassInfo(branch), [branch]);

  return (
    <div className="field comfy-workflow-dialog__details-field">
      <div className="field__label">
        Details
        {(canCopyWorkflow || onGenerate) && (
          <span className="comfy-workflow-dialog__details-actions">
            {onGenerate && (
              <Button icon={iconComfyUi} size="xs" onClick={onGenerate}>
                Generate with this workflow...
              </Button>
            )}
            {canCopyWorkflow && (
              <CopyWorkflowButton mediaPath={mediaPath} nodeId={branch.node_id} />
            )}
          </span>
        )}
      </div>

      <div className="comfy-workflow-dialog__details" role="group" aria-label="Details">
        <div
          className="comfy-workflow-dialog__selected-output"
          role="group"
          aria-label="Selected output"
        >
          <strong className="comfy-workflow-dialog__selected-label">{branch.label}</strong>
          <OutputIdentity branch={branch} />
          <p
            className={classNames(
              "comfy-workflow-dialog__source-status",
              branch.node_id === matchedNodeId && "comfy-workflow-dialog__source-status--matched",
            )}
          >
            {branch.node_id === matchedNodeId
              ? likelyLabel
              : branch.mismatches.length > 0
                ? `${mismatchLabel(branch.mismatches)} from the file`
                : onlyOutput
                  ? "Only output in embedded workflow — filename unverified"
                  : "Selected for inspection — source unverified"}
          </p>
        </div>
        {branch.prompts.length === 0 && (
          <p className="comfy-workflow-dialog__empty">
            Nothing on this path carries text - it renders from an image, not a prompt.
          </p>
        )}

        {branch.prompts.map((prompt) => (
          <PromptBox key={`${prompt.node_id}-${prompt.input_name}`} prompt={prompt} />
        ))}

        {branch.stages.length > 0 ? (
          <SamplingPasses branch={branch} sections={sections} />
        ) : (
          <SettingsGroups parameters={branch.parameters} loras={branch.loras} />
        )}

        {branch.map.length > 0 && (
          <ComfyWorkflowMap
            map={branch.map}
            passNumbers={passNumbers}
            passSettings={passSettings}
            output={branch.label}
            onSelect={
              branch.stages.length > 0
                ? (nodeId) =>
                    sections
                      .get(nodeId)
                      ?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() })
                : undefined
            }
          />
        )}
      </div>
    </div>
  );
}

const SKELETON_PROMPT_LINES = [
  ["100%", "92%", "64%"],
  ["100%", "48%"],
];
const SKELETON_SETTING_COUNT = 6;

/** The details column's outline, in the body slot the loaded details fill. */
function DetailsSkeleton() {
  return (
    <div
      className="comfy-workflow-dialog__body"
      role="status"
      aria-label="Loading workflow"
      aria-busy="true"
    >
      <div className="field comfy-workflow-dialog__details-field" aria-hidden="true">
        <div className="field__label">
          Details
          <Icon icon={iconLoader2} spin className="comfy-workflow-dialog__status-icon" />
        </div>
        <div className="comfy-workflow-dialog__details comfy-workflow-dialog__details--skeleton">
          <div className="comfy-workflow-dialog__selected-output">
            <span className="comfy-workflow-dialog__skeleton-line comfy-workflow-dialog__skeleton-line--title" />
            <span className="comfy-workflow-dialog__skeleton-line" style={{ width: "40%" }} />
          </div>
          {SKELETON_PROMPT_LINES.map((widths, index) => (
            <div key={index} className="comfy-workflow-dialog__prompt">
              <span className="comfy-workflow-dialog__skeleton-line comfy-workflow-dialog__skeleton-line--pill" />
              {widths.map((width, line) => (
                <span
                  key={line}
                  className="comfy-workflow-dialog__skeleton-line"
                  style={{ width }}
                />
              ))}
            </div>
          ))}
          <div className="comfy-workflow-dialog__parameters">
            {Array.from({ length: SKELETON_SETTING_COUNT }, (_, index) => (
              <span key={index} className="comfy-workflow-dialog__skeleton-tile" />
            ))}
          </div>
          <span className="comfy-workflow-dialog__skeleton-map" />
        </div>
      </div>
    </div>
  );
}

export function ComfyWorkflowDialog({
  mediaPath,
  mediaName,
  onClose,
  onGenerate,
}: ComfyWorkflowDialogProps) {
  const { loading, error, data } = useComfyWorkflowPrompts(mediaPath, true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const branches = useMemo(() => data?.branches ?? [], [data]);

  // A pick belongs to one file's workflow; another file starts from its own default.
  const dataChanged = useChanged(data);
  const mediaPathChanged = useChanged(mediaPath);
  if (dataChanged || mediaPathChanged) {
    setSelectedId(null);
  }

  // Something is always shown: the pick, else the filename match, else the first output.
  const selected =
    branches.find((branch) => branch.node_id === selectedId) ??
    branches.find((branch) => branch.node_id === data?.matched_node_id) ??
    branches[0];

  const name = <strong>{mediaName}</strong>;
  const description =
    data?.has_workflow === false ? (
      <>{name} carries no ComfyUI workflow.</>
    ) : data && branches.length === 0 ? (
      <>The workflow in {name} has no output node to trace prompts from.</>
    ) : (
      <>Prompts and settings from the workflow embedded in {name}.</>
    );
  const matchLabel = likelyLabel(data?.matched_by ?? []);
  const generation = selected?.generation;

  return (
    <Dialog
      title="ComfyUI workflow"
      role="dialog"
      panelClassName="comfy-workflow-dialog"
      description={description}
      onClose={onClose}
    >
      {loading && <DetailsSkeleton />}

      {error && <p className="comfy-workflow-dialog__status">{error}</p>}

      {!loading && !error && selected && (
        <div className="comfy-workflow-dialog__body">
          {branches.length > 1 && (
            <BranchList
              branches={branches}
              selectedId={selected.node_id}
              matchedNodeId={data?.matched_node_id}
              likelyLabel={matchLabel}
              onSelect={setSelectedId}
            />
          )}
          <BranchDetails
            key={`${mediaPath}|${selected.node_id}`}
            branch={selected}
            matchedNodeId={data?.matched_node_id}
            likelyLabel={matchLabel}
            onlyOutput={branches.length === 1}
            mediaPath={mediaPath}
            canCopyWorkflow={data?.has_editor_workflow === true}
            onGenerate={
              onGenerate && generation
                ? () => {
                    // Closed first: Generate opens as a dialog of its own, not over this one.
                    onClose();
                    onGenerate({
                      mediaPath,
                      mediaName,
                      nodeId: selected.node_id,
                      generation,
                      branch: selected,
                    });
                  }
                : undefined
            }
          />
        </div>
      )}
    </Dialog>
  );
}
