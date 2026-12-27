import { Fragment, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { EmbeddedGenerateWorkflow } from "@/features/automation/types";
import { fetchComfyEditorWorkflow } from "@/features/gallery/api/captions";
import { optionalThumbnailUrl } from "@/features/gallery/api/media";
import { ComfyWorkflowMap } from "@/features/gallery/components/ComfyWorkflowMap";
import { useComfyWorkflowPrompts } from "@/features/gallery/hooks/useComfyWorkflowPrompts";
import {
  branchPassInfo,
  outputHint,
  outputStatement,
  PASS_NOT_RUN,
  passList,
  splitLora,
} from "@/features/gallery/lib/comfyWorkflow";
import { relatedParts } from "@/features/gallery/lib/workflowTrace";
import { useChanged } from "@/shared/hooks/useChanged";
import { useCopyFeedback } from "@/shared/hooks/useCopyFeedback";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconChevronsUpDown,
  iconCircleCheck,
  iconCopy,
  iconInfo,
  iconWorkflow,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { isJsonCaption, readableJson } from "@/shared/lib/jsonCaption";
import { scrollBehavior } from "@/shared/lib/motion";
import type {
  ComfyMatchProperty,
  ComfyOutputBranch,
  ComfyParameter,
  ComfyPromptText,
  ComfySharedSettings,
} from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { CaptionEditor } from "@/shared/ui/CaptionEditor";
import { Dialog } from "@/shared/ui/Dialog";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem } from "@/shared/ui/Menu";
import { MiddleTruncate } from "@/shared/ui/MiddleTruncate";
import { Tooltip } from "@/shared/ui/Tooltip";

interface ComfyWorkflowDialogProps {
  mediaPath: string;
  mediaName: string;
  onClose: () => void;
  /** Offered for an output that runs without a source file; this dialog closes first. */
  onGenerate?: (workflow: EmbeddedGenerateWorkflow) => void;
}

// Model files get full-width rows; their names are too long to share a line.
const MODEL_FILE_PATTERN = /\.(safetensors|gguf|ckpt|pth?|bin|sft)$/i;
const READ_ONLY = () => {};

/** Marks a row or section as one part of the map, lit together with its box. */
interface PartProps {
  "data-part"?: string;
  className?: string;
}
type PartOf = (id: string | undefined, className?: string) => PartProps;

function OutputMenu({
  branches,
  selected,
  matchedNodeId,
  onSelect,
}: {
  branches: ComfyOutputBranch[];
  selected: ComfyOutputBranch;
  matchedNodeId: string | null | undefined;
  onSelect: (nodeId: string) => void;
}) {
  const menu = usePopupMenu();
  return (
    <div ref={menu.rootRef}>
      <Button
        iconEnd={iconChevronsUpDown}
        aria-label={`Output: ${selected.label}`}
        {...menu.triggerProps}
      >
        {selected.label}
      </Button>
      <Menu menu={menu} label="Workflow outputs" placement="bottom-start">
        {branches.map((branch) => (
          <MenuItem
            key={branch.node_id}
            kind="radio"
            checked={branch === selected}
            label={branch.label}
            description={outputHint(branch, branch.node_id === matchedNodeId)}
            onSelect={() => {
              menu.close();
              onSelect(branch.node_id);
            }}
          />
        ))}
      </Menu>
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
    >
      {label}
    </Button>
  );
}

function PromptSection({ prompt, part }: { prompt: ComfyPromptText; part: PartProps }) {
  const { copyState, copyLabel, copyText } = useCopyFeedback();
  const name = prompt.role === "negative" ? "Negative prompt" : "Prompt";
  return (
    <section {...part} aria-label={name}>
      <h3 className="workflow-section__title">
        <span>{name}</span>
        <IconButton
          icon={iconCopy}
          label={copyState === "idle" ? `Copy ${name.toLowerCase()}` : copyLabel}
          size="xs"
          variant="ghost"
          feedback={copyState}
          className="workflow-section__copy"
          onClick={() => void copyText(prompt.text)}
        />
      </h3>
      {isJsonCaption(prompt.text, null) ? (
        <CaptionEditor
          className="workflow-section__json"
          aria-label={name}
          value={readableJson(prompt.text)}
          editable={false}
          focusable={false}
          json
          onChange={READ_ONLY}
        />
      ) : (
        <p className="workflow-section__text">{prompt.text}</p>
      )}
    </section>
  );
}

/** One file of a pass: its kind, its name cut in the middle, and a LoRA's strength. */
function FileRow({
  kind,
  path,
  strength,
  part,
}: {
  kind: string;
  path: string;
  strength?: string | null;
  part: PartProps;
}) {
  return (
    <li {...part}>
      <span className="workflow-files__kind">{kind}</span>
      <Tooltip content={path}>
        <span className="workflow-files__name">
          <MiddleTruncate text={splitLora(path).name} />
        </span>
      </Tooltip>
      {strength && <b>{strength}</b>}
    </li>
  );
}

/** The files and settings of one pass, or those several share. */
function Settings({
  parameters,
  loras,
  partOf,
  partNamed,
}: {
  parameters: ComfyParameter[];
  loras: string[];
  partOf: PartOf;
  /** The box that holds this file, by its full name. */
  partNamed: (detail: string) => string | undefined;
}) {
  const models = parameters.filter((parameter) => MODEL_FILE_PATTERN.test(parameter.value));
  const settings = parameters.filter((parameter) => !models.includes(parameter));

  return (
    <>
      {models.length + loras.length > 0 && (
        <ul className="workflow-files">
          {models.map(({ label, value }) => (
            <FileRow
              key={`${label}-${value}`}
              kind={label}
              path={value}
              part={partOf(partNamed(value))}
            />
          ))}
          {loras.map((lora) => {
            const { folder, name, strength } = splitLora(lora);
            return (
              <FileRow
                key={lora}
                kind="LoRA"
                path={folder + name}
                strength={strength}
                part={partOf(partNamed(lora))}
              />
            );
          })}
        </ul>
      )}
      {settings.length > 0 && (
        <dl className="workflow-settings">
          {settings.map(({ label, value }) => (
            <div
              key={`${label}-${value}`}
              className={classNames(value.length > 13 && "workflow-settings__wide")}
            >
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

function SectionTitle({
  number,
  title,
  note,
  end,
}: {
  number?: number;
  title: string;
  note?: string | null;
  end?: ReactNode;
}) {
  return (
    <h3 className="workflow-section__title">
      {number !== undefined && <span className="workflow-pass-number">{number}</span>}
      <span>{title}</span>
      {note && <span className="workflow-section__note">{note}</span>}
      {end}
    </h3>
  );
}

function OutputView({
  branch,
  likely,
  only,
  mediaPath,
}: {
  branch: ComfyOutputBranch;
  likely: boolean;
  only: boolean;
  mediaPath: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [traced, setTraced] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const { passNumbers, passSettings } = useMemo(() => branchPassInfo(branch), [branch]);
  const { map } = branch;
  const at = traced ?? chosen;
  const related = useMemo(() => relatedParts(map, at), [map, at]);

  // A row lights its box and a box its row; both are found by the file or node they name.
  const partNamed = (detail: string) => map.find((node) => node.detail.includes(detail))?.id;
  const partOf: PartOf = (id, className) => ({
    "data-part": id,
    className:
      classNames(
        className,
        id !== undefined && id === at && "workflow-part--at",
        id !== undefined && id !== at && related.boxes.has(id) && "workflow-part--related",
      ) || undefined,
  });
  const section = (id: string | undefined, skipped = false) =>
    partOf(id, classNames("workflow-section", skipped && "workflow-section--skipped"));

  // One listener for the list: whatever part the pointer is in lights its box.
  const handlePointerOver = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") return;
    const part = (event.target as Element).closest<HTMLElement>("[data-part]");
    setTraced(part?.dataset.part ?? null);
  };
  const choose = (id: string | null) => {
    setChosen(id);
    if (id === null) return;
    listRef.current
      ?.querySelector(`[data-part="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
  };

  const settingsProps = { partOf, partNamed };
  const renderShared = (shared: ComfySharedSettings) => {
    const passes = passList(shared.passes.flatMap((nodeId) => passNumbers.get(nodeId) ?? []));
    return (
      <section
        key={shared.passes.join(",")}
        className="workflow-section"
        aria-label={`Shared by ${passes.toLowerCase()}`}
      >
        <SectionTitle title="Shared" note={passes} />
        <Settings parameters={shared.parameters} loras={shared.loras} {...settingsProps} />
      </section>
    );
  };

  const savedAs = branch.filename
    ? ["Saved as", branch.filename]
    : branch.filename_prefix
      ? ["File name prefix", branch.filename_prefix]
      : ["Saved as", branch.is_preview ? "Not saved, only a preview" : "Not recorded"];
  const inputs = map.filter((node) => node.kind === "input");
  const lonePass = passNumbers.size === 1 ? [...passNumbers.keys()][0] : undefined;

  return (
    <div className="comfy-workflow-dialog__main">
      {map.length > 0 && (
        /* oxlint-disable-next-line jsx-a11y/click-events-have-key-events,
           jsx-a11y/no-static-element-interactions
           -- a click beside the boxes lets go of the picked one, which each box does too */
        <div className="comfy-workflow-dialog__map" onClick={() => setChosen(null)}>
          <ComfyWorkflowMap
            map={map}
            passNumbers={passNumbers}
            passSettings={passSettings}
            output={branch.label}
            traced={traced}
            onTrace={setTraced}
            chosen={chosen}
            onChoose={choose}
            picture={likely || only ? optionalThumbnailUrl(mediaPath, 96) : undefined}
          />
        </div>
      )}
      <div
        ref={listRef}
        className="comfy-workflow-dialog__sections"
        role="region"
        aria-label="Settings of this output"
        tabIndex={0}
        onPointerOver={handlePointerOver}
        onPointerLeave={() => setTraced(null)}
      >
        {branch.prompts.map((prompt) => (
          <PromptSection
            key={`${prompt.node_id}-${prompt.input_name}`}
            prompt={prompt}
            part={section(
              map.find(
                (node) =>
                  node.kind === "prompt" &&
                  (node.role ?? "positive") ===
                    (prompt.role === "negative" ? "negative" : "positive") &&
                  node.detail.includes(prompt.text),
              )?.id,
            )}
          />
        ))}

        {branch.stages.map((stage, index) => {
          const notRun = PASS_NOT_RUN[stage.status];
          const empty = stage.parameters.length + stage.loras.length === 0;
          return (
            <Fragment key={stage.node_id}>
              {branch.shared.filter(({ passes }) => passes[0] === stage.node_id).map(renderShared)}
              <section
                {...section(stage.node_id, notRun !== null)}
                aria-label={`Pass ${index + 1}: ${stage.label}${notRun ? `, ${notRun.flag.toLowerCase()}` : ""}`}
              >
                <SectionTitle
                  number={index + 1}
                  title={stage.label}
                  note={stage.group}
                  end={
                    notRun && (
                      <Tooltip content={notRun.reason}>
                        <span className="workflow-section__flag">{notRun.flag}</span>
                      </Tooltip>
                    )
                  }
                />
                {empty ? (
                  <p className="workflow-section__text">
                    {stage.status === "bypassed"
                      ? "The workflow does not record this bypassed node's settings."
                      : "No settings of its own."}
                  </p>
                ) : (
                  <Settings parameters={stage.parameters} loras={stage.loras} {...settingsProps} />
                )}
              </section>
            </Fragment>
          );
        })}

        {branch.stages.length === 0 && branch.parameters.length + branch.loras.length > 0 && (
          <section {...section(lonePass)} aria-label="Settings">
            <SectionTitle title="Settings" />
            <Settings parameters={branch.parameters} loras={branch.loras} {...settingsProps} />
          </section>
        )}

        <section
          {...section(map.find((node) => node.kind === "output")?.id)}
          aria-label="Output settings"
        >
          <SectionTitle title="Output" />
          {inputs.length > 0 && (
            <ul className="workflow-files">
              {inputs.map((node) => (
                <FileRow
                  key={node.id}
                  kind="Start"
                  path={node.detail[0] ?? node.label}
                  part={partOf(node.id)}
                />
              ))}
            </ul>
          )}
          {branch.stages.length > 0 && (
            <Settings parameters={branch.parameters} loras={branch.loras} {...settingsProps} />
          )}
          <dl className="workflow-settings">
            {[["Node", `${branch.node_id}, ${branch.class_type}`], savedAs].map(
              ([label, value]) => (
                <div key={label} className="workflow-settings__wide">
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ),
            )}
          </dl>
        </section>
      </div>
    </div>
  );
}

/** The map's and the list's places while the workflow is read, which can take seconds. */
function WorkflowSkeleton() {
  return (
    <div
      className="comfy-workflow-dialog__main"
      role="status"
      aria-label="Loading workflow"
      aria-busy="true"
    >
      <div className="comfy-workflow-dialog__map" />
      <div className="comfy-workflow-dialog__sections">
        {["100%", "92%", "64%", "100%", "48%"].map((width, index) => (
          <span key={index} className="comfy-workflow-dialog__skeleton" style={{ width }} />
        ))}
      </div>
    </div>
  );
}

const NO_MATCHES: ComfyMatchProperty[] = [];

/** How a file was made: the workflow ComfyUI embedded in it, cut down to one output. */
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
  if (dataChanged || mediaPathChanged) setSelectedId(null);

  // Something is always shown: the pick, else the likely output, else the first.
  const selected =
    branches.find((branch) => branch.node_id === selectedId) ??
    branches.find((branch) => branch.node_id === data?.matched_node_id) ??
    branches[0];
  const only = branches.length === 1;
  const likely = selected !== undefined && selected.node_id === data?.matched_node_id;
  const generation = selected?.generation;

  let message: string | null = error;
  if (!loading && !error && !selected) {
    message =
      data?.has_workflow === false
        ? "This file carries no ComfyUI workflow."
        : "The workflow in this file has no output to trace settings from.";
  }

  return (
    <Dialog
      title="ComfyUI workflow"
      subtitle={mediaName}
      panelClassName={classNames(
        "comfy-workflow-dialog",
        branches.length > 1 && "comfy-workflow-dialog--several",
        message !== null && "comfy-workflow-dialog--message",
      )}
      onClose={onClose}
    >
      {loading && <WorkflowSkeleton />}
      {message !== null && (
        <p className="comfy-workflow-dialog__message" role={error ? "alert" : undefined}>
          {message}
        </p>
      )}

      {!loading && !error && selected && (
        <>
          <div className="comfy-workflow-dialog__bar">
            <div className="comfy-workflow-dialog__output" role="group" aria-label="Output">
              {only ? (
                <b>{selected.label}</b>
              ) : (
                <>
                  <OutputMenu
                    branches={branches}
                    selected={selected}
                    matchedNodeId={data?.matched_node_id}
                    onSelect={setSelectedId}
                  />
                  <span className="comfy-workflow-dialog__position">
                    {branches.indexOf(selected) + 1} of {branches.length}
                  </span>
                </>
              )}
              <p
                className={classNames(
                  "comfy-workflow-dialog__statement",
                  likely && "comfy-workflow-dialog__statement--likely",
                )}
              >
                <Icon icon={likely ? iconCircleCheck : iconInfo} />
                <span>
                  {outputStatement(selected, {
                    likely,
                    only,
                    matchedBy: data?.matched_by ?? NO_MATCHES,
                  })}
                </span>
              </p>
            </div>
            {data?.has_editor_workflow && (
              <CopyWorkflowButton mediaPath={mediaPath} nodeId={selected.node_id} />
            )}
            {onGenerate && generation && (
              <Button
                icon={iconWorkflow}
                onClick={() => {
                  // Closed first: the job sheet opens as a dialog of its own, not over this one.
                  onClose();
                  onGenerate({
                    mediaPath,
                    mediaName,
                    nodeId: selected.node_id,
                    generation,
                    branch: selected,
                  });
                }}
              >
                Generate with this workflow...
              </Button>
            )}
          </div>
          <OutputView
            key={`${mediaPath}|${selected.node_id}`}
            branch={selected}
            likely={likely}
            only={only}
            mediaPath={mediaPath}
          />
        </>
      )}
    </Dialog>
  );
}
