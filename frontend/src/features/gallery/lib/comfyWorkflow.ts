import { COMFY_WORKFLOW_EXTENSIONS } from "@/shared/constants";
import type {
  ComfyMatchProperty,
  ComfyOutputBranch,
  ComfyParameter,
  ComfyPassStatus,
} from "@/shared/types";

const COMFY_WORKFLOW_EXTENSION_SET = new Set<string>(COMFY_WORKFLOW_EXTENSIONS);

/** How a box that did not run, or ran switched off, reads; one that ran carries no flag. */
export const PASS_NOT_RUN: Record<ComfyPassStatus, { flag: string; reason: string } | null> = {
  ran: null,
  switched_off: { flag: "Skipped", reason: "Switched off in the workflow" },
  bypassed: { flag: "Bypassed", reason: "Bypassed in the workflow" },
  disabled: { flag: "Off", reason: "Switched off in its own settings" },
};

const MATCH_PROPERTY_LABELS: Record<ComfyMatchProperty, string> = {
  size: "size",
  aspect_ratio: "aspect ratio",
  length: "length",
};

/** "a", "a and b", "a, b and c". */
function joinWords(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

const propertyWords = (properties: ComfyMatchProperty[]) =>
  joinWords(properties.map((property) => MATCH_PROPERTY_LABELS[property]));

/** One line under an output's name in the menu: how it relates to the file, and its node. */
export function outputHint(branch: ComfyOutputBranch, likely: boolean): string {
  const relation = likely
    ? "Likely made this file"
    : branch.is_preview
      ? "Preview"
      : branch.mismatches.length > 0
        ? `Name matches, ${propertyWords(branch.mismatches)} ${branch.mismatches.length > 1 ? "differ" : "differs"}`
        : branch.matches_filename
          ? "Name matches"
          : null;
  return [relation, `node ${branch.node_id}`].filter(Boolean).join(", ");
}

/** Whether an output made the file, in a sentence, and what says so. */
export function outputStatement(
  branch: ComfyOutputBranch,
  { likely, only, matchedBy }: { likely: boolean; only: boolean; matchedBy: ComfyMatchProperty[] },
): string {
  if (likely) {
    const words = joinWords(["name", ...matchedBy.map((entry) => MATCH_PROPERTY_LABELS[entry])]);
    const verb = matchedBy.length > 0 ? "match" : "matches";
    return `${words[0].toUpperCase()}${words.slice(1)} ${verb}, so this output likely made the file.`;
  }
  if (branch.mismatches.length > 0) {
    const verb = branch.mismatches.length > 1 ? "differ" : "differs";
    return `The name matches, but the ${propertyWords(branch.mismatches)} ${verb} from the file.`;
  }
  if (branch.matches_filename) return "The name matches, but so does another output's.";
  if (branch.is_preview) return "A preview. ComfyUI did not save this one.";
  if (!only) return "Nothing links this output to the file.";
  return branch.filename || branch.filename_prefix
    ? "The only output, though its name differs from the file's."
    : "The only output. Its file name was not recorded, so it cannot be checked.";
}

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
