import { COMFY_WORKFLOW_EXTENSIONS } from "@/shared/constants";
import type { ComfyOutputBranch, ComfyParameter, ComfyPassStatus } from "@/shared/types";

const COMFY_WORKFLOW_EXTENSION_SET = new Set<string>(COMFY_WORKFLOW_EXTENSIONS);

/** How a box that did not run, or ran switched off, reads; one that ran carries no flag. */
export const PASS_NOT_RUN: Record<ComfyPassStatus, { flag: string; status: string } | null> = {
  ran: null,
  switched_off: { flag: "Skipped — switched off", status: "skipped" },
  bypassed: { flag: "Bypassed", status: "bypassed" },
  disabled: { flag: "Off", status: "off" },
};

/** A file path as its folder, separator included, and its name. */
export function splitPath(path: string): { folder: string; name: string } {
  const cut = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1;
  return { folder: path.slice(0, cut), name: path.slice(cut) };
}

/** Splits the backend's `folder/name.safetensors (strength)` display string for styling. */
export function splitLora(lora: string): { folder: string; name: string; strength: string | null } {
  const match = /^(.*?) \(([^()]+)\)$/.exec(lora);
  return { ...splitPath(match ? match[1] : lora), strength: match ? match[2] : null };
}

/** "Pass 2", "Passes 1, 2" or "Passes 3–6": runs of three or more collapse to a range. */
export function passList(numbers: number[]): string {
  if (numbers.length === 1) return `Pass ${numbers[0]}`;
  const parts: string[] = [];
  for (let start = 0; start < numbers.length;) {
    let end = start;
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1) end += 1;
    if (end - start >= 2) parts.push(`${numbers[start]}–${numbers[end]}`);
    else parts.push(...numbers.slice(start, end + 1).map(String));
    start = end + 1;
  }
  return `Passes ${parts.join(", ")}`;
}

/** Pass numbers as the sections use them; a single pass is pass 1 and owns every setting. */
export function branchPassInfo(branch: ComfyOutputBranch): {
  passNumbers: Map<string, number>;
  passSettings: Map<string, ComfyParameter[]>;
} {
  const passes =
    branch.stages.length > 0
      ? branch.stages.map((stage) => stage.node_id)
      : branch.map.filter((node) => node.kind === "pass").map((node) => node.id);
  const passNumbers = new Map(passes.map((nodeId, index) => [nodeId, index + 1]));
  const passSettings =
    branch.stages.length > 0
      ? new Map(branch.stages.map((stage) => [stage.node_id, stage.parameters]))
      : new Map(passes.map((nodeId) => [nodeId, branch.parameters]));
  return { passNumbers, passSettings };
}

export function supportsComfyWorkflow(path: string): boolean {
  const dot = path.lastIndexOf(".");
  if (dot === -1) return false;
  return COMFY_WORKFLOW_EXTENSION_SET.has(path.slice(dot).toLowerCase());
}
