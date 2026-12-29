import { useId, useState } from "react";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import { fetchComfyEditorWorkflow } from "@/entities/caption/api/captions";
import { useComfyWorkflowPrompts } from "@/entities/comfy/useComfyWorkflowPrompts";
import { splitLora } from "@/entities/comfy/comfyWorkflow";
import { useCopyFeedback } from "@/shared/hooks/useCopyFeedback";
import { iconCopy, iconWorkflow } from "@/shared/icons";
import { Button } from "@/shared/ui/Button";
import { DisclosureButton } from "@/shared/ui/Disclosure";
import { useInspectorSection } from "./useInspectorSection";

function stripExtension(name: string): string {
  const leaf = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  return leaf.replace(/\.(safetensors|gguf|ckpt|pth?|bin|sft)$/i, "");
}

interface InspectorComfySummaryProps {
  mediaPath: string;
  mediaName: string;
  busy?: boolean;
  onShowWorkflow: () => void;
  onGenerate?: (workflow: EmbeddedGenerateWorkflow) => void;
}

/** Collapsible ComfyUI workflow summary in the inspector, matching the open Details disclosure. */
export function InspectorComfySummary({
  mediaPath,
  mediaName,
  busy = false,
  onShowWorkflow,
  onGenerate,
}: InspectorComfySummaryProps) {
  const [open, toggleOpen] = useInspectorSection("comfyWorkflow");
  const bodyId = useId();
  const { data } = useComfyWorkflowPrompts(mediaPath, true);
  const { copyState, copyText } = useCopyFeedback();
  const [copying, setCopying] = useState(false);

  const branches = data?.branches ?? [];
  const selected =
    branches.find((branch) => branch.node_id === data?.matched_node_id) ?? branches[0];

  const allParams = selected
    ? [
        ...selected.parameters,
        ...selected.shared.flatMap((shared) => shared.parameters),
        ...(selected.stages[0]?.parameters ?? []),
      ]
    : [];
  const paramOf = (label: string) =>
    allParams.find((param) => param.label.toLowerCase() === label.toLowerCase())?.value;

  const loras = selected
    ? selected.loras.length > 0
      ? selected.loras
      : [...selected.shared.flatMap((shared) => shared.loras), ...(selected.stages[0]?.loras ?? [])]
    : [];

  const modelValue = paramOf("Model") ?? paramOf("Checkpoint");
  const sampler = paramOf("Sampler");
  const steps = paramOf("Steps");
  const cfg = paramOf("CFG");
  const seed = paramOf("Seed");
  const samplerSummary = [sampler, steps && `${steps} steps`, cfg && `CFG ${cfg}`]
    .filter(Boolean)
    .join(", ");

  const rows: Array<[string, string]> = [];
  if (modelValue) rows.push(["Model", stripExtension(modelValue)]);
  if (loras.length > 0) {
    rows.push([
      loras.length > 1 ? "LoRAs" : "LoRA",
      loras
        .map((entry) => {
          const { name, strength } = splitLora(entry);
          return [stripExtension(name), strength].filter(Boolean).join(" ");
        })
        .join(", "),
    ]);
  }
  if (samplerSummary) rows.push(["Sampler", samplerSummary]);
  if (seed) rows.push(["Seed", seed]);

  const countLabel =
    branches.length > 1 ? `${branches.length} outputs` : branches.length === 1 ? "embedded" : "";

  const generation = selected?.generation;
  const copyLabel = copyState === "copied" ? "Copied" : copyState === "error" ? "Failed" : "Copy";

  return (
    <section className="inspector__disc" aria-label="ComfyUI workflow">
      <DisclosureButton
        className="inspector__disc-head"
        open={open}
        controls={bodyId}
        label="ComfyUI workflow"
        onClick={toggleOpen}
      >
        {countLabel && <span className="inspector__disc-count">{countLabel}</span>}
      </DisclosureButton>
      {open && (
        <div id={bodyId} className="inspector__disc-body">
          {rows.length > 0 && (
            <dl className="inspector__facts">
              {rows.map(([label, value]) => (
                <div key={label} className="inspector__fact">
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="inspector__disc-actions">
            <Button size="xs" icon={iconWorkflow} disabled={busy} onClick={onShowWorkflow}>
              Show workflow
            </Button>
            {data?.has_editor_workflow && selected && (
              <Button
                size="xs"
                variant="text"
                icon={iconCopy}
                busy={copying}
                feedback={copyState}
                disabled={busy}
                onClick={() => {
                  setCopying(true);
                  void copyText(fetchComfyEditorWorkflow(mediaPath, selected.node_id)).finally(() =>
                    setCopying(false),
                  );
                }}
              >
                {copyLabel}
              </Button>
            )}
            {onGenerate && selected && generation && (
              <Button
                size="xs"
                variant="text"
                disabled={busy}
                onClick={() =>
                  onGenerate({
                    mediaPath,
                    mediaName,
                    nodeId: selected.node_id,
                    generation,
                    branch: selected,
                  })
                }
              >
                Generate...
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
