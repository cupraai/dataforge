import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { PASS_NOT_RUN, splitLora } from "@/entities/comfy/comfyWorkflow";
import { layoutWorkflowMap, splitLabel } from "@/entities/comfy/workflowMapLayout";
import { relatedParts, wireKey } from "@/entities/comfy/workflowTrace";
import { classNames } from "@/shared/lib/classNames";
import type { ComfyMapNode, ComfyParameter } from "@/shared/types";
import { Tooltip } from "@/shared/ui/Tooltip";

/** The settings a pass's tooltip leads with, in this order; the rest are in its section. */
const PASS_TIP_SETTINGS = ["Steps", "CFG", "Denoise", "Sampler", "Scheduler", "Seed"];

function kindName(node: ComfyMapNode, passNumber: number | undefined): string {
  switch (node.kind) {
    case "pass":
      return passNumber === undefined ? "Pass" : `Pass ${passNumber}`;
    case "loras":
      return node.detail.length > 1 ? `${node.detail.length} LoRAs` : "LoRA";
    case "prompt":
      return node.role === "negative" ? "Negative prompt" : "Prompt";
    case "input":
      if (node.reference) return node.reference;
      return node.media === "video"
        ? "Start video"
        : node.media === "audio"
          ? "Audio"
          : "Start image";
    case "model":
      return "Model";
    case "spectrum":
      return "Spectrum";
    case "clip":
      return "CLIP";
    case "vae":
      return "VAE";
    case "output":
      return "Output";
  }
}

/** Whether a label is a file name, whose end tells it apart, so it is cut in the middle. */
function isFileName(node: ComfyMapNode): boolean {
  return (
    node.kind === "input" || node.kind === "model" || node.kind === "clip" || node.kind === "vae"
  );
}

/** What a box's label leaves out: whether it ran, its files or text, and its main settings. */
function BoxTip({
  node,
  settings,
  output,
}: {
  node: ComfyMapNode;
  settings: ComfyParameter[];
  output: string;
}) {
  const notRun = PASS_NOT_RUN[node.status];
  const rows = [
    ...PASS_TIP_SETTINGS.flatMap((label) =>
      settings.filter((parameter) => parameter.label === label),
    ),
    ...node.settings,
  ];
  const lines =
    node.kind === "output"
      ? [output]
      : node.kind === "loras"
        ? node.detail.map((lora) => {
            const { folder, name, strength } = splitLora(lora);
            return `${folder}${name}${strength ? ` · ${strength}` : ""}`;
          })
        : node.detail.length > 0
          ? node.detail
          : [node.label];

  return (
    <span className="workflow-map-tip">
      {notRun && <span>{notRun.reason}</span>}
      {lines.map((line) => (
        <span key={line} className="workflow-map-tip__line">
          {line}
        </span>
      ))}
      {rows.length > 0 && (
        <span className="workflow-map-tip__settings">
          {rows.map((parameter) => (
            <span key={`${parameter.label}-${parameter.value}`} className="workflow-map-tip__row">
              <span>{parameter.label}</span>
              <b>{parameter.value}</b>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

function BoxLabel({ node }: { node: ComfyMapNode }) {
  const { head, tail } = splitLabel(node.label, isFileName(node));
  return (
    <span className="workflow-map__label">
      <span className="workflow-map__label-head">{head}</span>
      {tail && <span className="workflow-map__label-tail">{tail}</span>}
    </span>
  );
}

interface ComfyWorkflowMapProps {
  map: ComfyMapNode[];
  /** 1-based numbers of the passes, matching their sections. */
  passNumbers: ReadonlyMap<string, number>;
  /** Each pass's own settings, for its tooltip. */
  passSettings: ReadonlyMap<string, ComfyParameter[]>;
  /** What the output box's tooltip names it. */
  output: string;
  /** The box pointed at, here or in a list beside the map; the map keeps its own without one. */
  traced?: string | null;
  onTrace?: (id: string | null) => void;
  /** The box picked last, which stays marked while nothing is pointed at. */
  chosen?: string | null;
  /** Makes every box a button; without it they only explain themselves. */
  onChoose?: (id: string | null) => void;
  /** The file itself, drawn in the output box. */
  picture?: string;
}

/**
 * What feeds each sampling pass, down to the output. Boxes are gray; only what belongs to the
 * pointed or picked one takes the accent.
 */
export function ComfyWorkflowMap({
  map,
  passNumbers,
  passSettings,
  output,
  traced,
  onTrace,
  chosen = null,
  onChoose,
  picture,
}: ComfyWorkflowMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const [ownTrace, setOwnTrace] = useState<string | null>(null);
  const layout = useMemo(
    () => (available > 0 ? layoutWorkflowMap(map, available) : null),
    [map, available],
  );
  const trace = onTrace ? onTrace : setOwnTrace;
  const at = (onTrace ? traced : ownTrace) ?? chosen;
  const related = useMemo(() => relatedParts(map, at), [map, at]);

  // Drawn at the column's own width in CSS pixels, so the text never scales.
  useLayoutEffect(() => {
    const element = mapRef.current;
    if (!element) return;
    const update = () => setAvailable(Math.floor(element.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={mapRef}
      className={classNames("workflow-map", related.boxes.size > 0 && "workflow-map--tracing")}
      style={layout ? { height: layout.height } : undefined}
      role="group"
      aria-label="Workflow map"
    >
      {layout && (
        <svg
          className="workflow-map__wires"
          width={layout.width}
          height={layout.height}
          aria-hidden="true"
        >
          {layout.edges.map((edge) => (
            <path
              key={wireKey(edge.from, edge.to)}
              className={classNames(
                "workflow-map__wire",
                !edge.ran && "workflow-map__wire--skipped",
                related.wires.has(wireKey(edge.from, edge.to)) && "workflow-map__wire--lit",
              )}
              d={edge.path}
            />
          ))}
        </svg>
      )}

      {layout?.nodes.map(({ node, ran, x, y, width, height }) => {
        const number = passNumbers.get(node.id);
        const kind = kindName(node, number);
        const notRun = PASS_NOT_RUN[node.status];
        const box = {
          className: classNames(
            "workflow-map__box",
            `workflow-map__box--${node.kind}`,
            !ran && "workflow-map__box--skipped",
            related.boxes.has(node.id) && "workflow-map__box--lit",
            node.id === at && "workflow-map__box--at",
          ),
          style: { left: x, top: y, width, height },
          "data-part": node.id,
          "aria-label": `${kind}: ${node.label}${notRun ? `, ${notRun.flag.toLowerCase()}` : ""}`,
          onPointerEnter: (event: React.PointerEvent) => {
            if (event.pointerType !== "touch") trace(node.id);
          },
          onPointerLeave: () => trace(null),
          onFocus: (event: React.FocusEvent) => {
            if (event.currentTarget.matches(":focus-visible")) trace(node.id);
          },
          onBlur: () => trace(null),
        };
        const body = (
          <>
            {node.kind === "pass" && (
              <span className="workflow-pass-number" aria-hidden="true">
                {number}
              </span>
            )}
            {node.kind === "output" && picture && (
              <img src={picture} alt="" className="workflow-map__picture" />
            )}
            <span className="workflow-map__text">
              <span className="workflow-map__kind">
                {kind}
                {notRun && <span>{notRun.flag}</span>}
              </span>
              <BoxLabel node={node} />
            </span>
          </>
        );
        return (
          <Tooltip
            key={node.id}
            content={
              <BoxTip node={node} settings={passSettings.get(node.id) ?? []} output={output} />
            }
          >
            {onChoose ? (
              <button
                {...box}
                type="button"
                aria-pressed={chosen === node.id}
                onClick={(event) => {
                  event.stopPropagation();
                  onChoose(chosen === node.id ? null : node.id);
                }}
              >
                {body}
              </button>
            ) : (
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focus opens its tip
              <span {...box} role="img" tabIndex={0}>
                {body}
              </span>
            )}
          </Tooltip>
        );
      })}
    </div>
  );
}
