/**
 * Ideogram's two JSON prompt formats, as captions and as ComfyUI prompts:
 * - a caption, for text to image: https://docs.ideogram.ai/prompting/json-prompting
 * - an edit instruction, for Ideogram 4.6 image to image:
 *   https://github.com/ideogram-oss/ideogram4.6/blob/main/docs/prompting.md
 */
export const DESCRIPTION_KEY = "high_level_description";
export const STYLE_KEY = "style_description";
export const LAYOUT_KEY = "compositional_deconstruction";
/** A caption's keys, in the order Ideogram reads them. */
export const CAPTION_KEYS = [DESCRIPTION_KEY, STYLE_KEY, LAYOUT_KEY];
/** A photograph takes `photo`, anything else `art_style`. */
export const STYLE_KEYS = [
  "aesthetics",
  "lighting",
  "photo",
  "medium",
  "art_style",
  "color_palette",
];
export const LAYOUT_KEYS = ["background", "elements"];
export const ELEMENT_KEYS = ["type", "bbox", "text", "desc", "color_palette"];
export const ELEMENT_TYPES = ["obj", "text"];
export const MEDIUMS = ["photograph", "illustration", "3d_render", "painting", "graphic_design"];
export const MAX_IMAGE_PALETTE = 16;
export const MAX_ELEMENT_PALETTE = 5;
export const HEX_COLOR = /^#[0-9a-f]{6}$/i;
/** Ideogram 4.5 and 4.6 read this much of a prompt; past it the end is lost. */
const PROMPT_CHAR_LIMIT = 10_000;

export const INSTRUCTION_KEY = "instruction_caption";
const SUMMARY_KEY = "high_level_instruction";
/**
 * An instruction's entry lists, in the order Ideogram reads them: what a note calls each, and the
 * entry types Ideogram's edit model was trained on there.
 */
export const INSTRUCTION_LISTS = {
  content_change_instructions: {
    name: "Content change",
    types: [
      "object_reference:object_modify",
      "object_reference:object_move",
      "object_add",
      "object_remove",
      "character_reference:character_modify",
      "character_reference:character_move",
      "character_add",
      "character_remove",
      "text_reference:text_modify",
      "text_reference:text_move",
      "text_add",
      "text_remove",
      "style_reference",
      "perspective_shift",
      "spot_change",
      "background_variation",
      "color_palette",
      "layout_reference",
      "background_removal",
      "ui_change",
      "inpainting",
      "upscale",
      "resolution_changes",
      "aspect_ratio_changes",
      "general_edits",
    ],
  },
  content_that_stay_the_same: {
    name: "Kept content",
    types: [
      "object_reference:object_same",
      "character_reference:character_same",
      "text_reference:text_same",
      "background_reference",
      "layout_reference",
      "style_reference",
    ],
  },
  style_change_instructions: {
    name: "Style change",
    types: ["style_reference", "style_transfer", "color_palette"],
  },
  style_that_stay_the_same: { name: "Kept style", types: ["style_reference", "color_palette"] },
} satisfies Record<string, { name: string; types: readonly string[] }>;
export type InstructionList = keyof typeof INSTRUCTION_LISTS;
export const INSTRUCTION_LIST_KEYS = Object.keys(INSTRUCTION_LISTS) as InstructionList[];
/** An instruction's keys, in the order Ideogram reads them. */
export const INSTRUCTION_KEYS = [SUMMARY_KEY, ...INSTRUCTION_LIST_KEYS];
const ENTRY_KEYS = ["type", "desc"];

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseObject(text: string): JsonObject | null {
  if (!text.trimStart().startsWith("{")) return null;
  try {
    const data: unknown = JSON.parse(text);
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

const ROOT_KEYS = [...CAPTION_KEYS, INSTRUCTION_KEY];
const NON_PROSE_KEYS = new Set(["type", "bbox", "color_palette", "medium"]);

function collectProseStrings(value: unknown, into: string[]) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed && !HEX_COLOR.test(trimmed)) into.push(trimmed);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectProseStrings(item, into);
    return;
  }
  if (!isObject(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    if (NON_PROSE_KEYS.has(key)) continue;
    collectProseStrings(entry, into);
  }
}

/**
 * Human-readable prose values of an Ideogram caption or edit instruction, leaving out schema
 * keys, coordinates, palettes, and enum fields. `null` when `text` is not Ideogram JSON.
 */
export function ideogramProseTexts(text: string): string[] | null {
  const data = parseObject(text);
  if (data === null || !ROOT_KEYS.some((key) => key in data)) return null;
  const segments: string[] = [];
  collectProseStrings(data, segments);
  return segments;
}

/**
 * Whether the editor offers Ideogram's keys and swatches: JSON that names one of Ideogram's
 * top-level keys, or no key yet, so a caption started from `{` gets them too. Read from the
 * text, so a half-typed key that breaks the JSON keeps them.
 */
export function editsAsIdeogram(text: string): boolean {
  if (!text.trimStart().startsWith("{")) return false;
  return ROOT_KEYS.some((key) => text.includes(`"${key}"`)) || !/"\s*:/.test(text);
}

function outOfOrder(object: JsonObject, order: readonly string[]): boolean {
  const present = Object.keys(object).filter((key) => order.includes(key));
  return present.join() !== order.filter((key) => present.includes(key)).join();
}

function paletteIssue(value: unknown, limit: number, owner: string): string | null {
  if (!Array.isArray(value)) return `${owner} color_palette is not a list`;
  if (value.length > limit) {
    return `${owner} color_palette has ${value.length} colors, over ${limit}`;
  }
  const bad = value.find((color) => typeof color !== "string" || !HEX_COLOR.test(color));
  return bad === undefined
    ? null
    : `${owner} color_palette has ${JSON.stringify(bad)}, not #RRGGBB`;
}

function isGridBox(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 4) return false;
  if (!value.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1000)) {
    return false;
  }
  const [yMin, xMin, yMax, xMax] = value as number[];
  return yMin < yMax && xMin < xMax;
}

function styleIssues(style: unknown): string[] {
  if (!isObject(style)) return [`${STYLE_KEY} is not an object`];
  const issues: string[] = [];
  if ("photo" in style && "art_style" in style) {
    issues.push("Style has both photo and art_style: use photo for photographs only");
  }
  if ("color_palette" in style) {
    const issue = paletteIssue(style.color_palette, MAX_IMAGE_PALETTE, "Style");
    if (issue) issues.push(issue);
  }
  return issues;
}

function elementIssues(element: unknown, index: number): string[] {
  const name = `Element ${index + 1}`;
  if (!isObject(element)) return [`${name} is not an object`];
  const issues: string[] = [];
  if (element.type !== "obj" && element.type !== "text") {
    issues.push(`${name} type is not obj or text`);
  }
  if (element.type === "text" && typeof element.text !== "string") {
    issues.push(`${name} is text without text`);
  }
  if (typeof element.desc !== "string") issues.push(`${name} has no desc`);
  if ("bbox" in element && !isGridBox(element.bbox)) {
    issues.push(`${name} bbox is not [y_min, x_min, y_max, x_max] within 0-1000`);
  }
  if ("color_palette" in element) {
    const issue = paletteIssue(element.color_palette, MAX_ELEMENT_PALETTE, name);
    if (issue) issues.push(issue);
  }
  return issues;
}

function layoutIssues(data: JsonObject): string[] {
  if (!(LAYOUT_KEY in data)) return [`Missing ${LAYOUT_KEY}`];
  const layout = data[LAYOUT_KEY];
  if (!isObject(layout)) return [`${LAYOUT_KEY} is not an object`];
  const issues = LAYOUT_KEYS.filter((key) => !(key in layout)).map(
    (key) => `Missing ${LAYOUT_KEY}.${key}`,
  );
  if (!("elements" in layout)) return issues;
  if (!Array.isArray(layout.elements)) return [...issues, "elements is not a list"];
  return [...issues, ...layout.elements.flatMap(elementIssues)];
}

function captionIssues(data: JsonObject): string[] {
  const issues: string[] = [];
  const description = data[DESCRIPTION_KEY];
  if (typeof description !== "string" || !description.trim()) {
    issues.push(`Empty ${DESCRIPTION_KEY}`);
  }
  if (STYLE_KEY in data) issues.push(...styleIssues(data[STYLE_KEY]));
  issues.push(...layoutIssues(data));
  if (outOfOrder(data, CAPTION_KEYS)) {
    issues.push(`Keys out of order: ${CAPTION_KEYS.filter((key) => key in data).join(", ")}`);
  }
  return issues;
}

function entryIssues(entry: unknown, index: number, list: InstructionList): string[] {
  const name = `${INSTRUCTION_LISTS[list].name} ${index + 1}`;
  if (!isObject(entry)) return [`${name} is not an object`];
  const issues: string[] = [];
  const types: readonly string[] = INSTRUCTION_LISTS[list].types;
  if (typeof entry.type !== "string") issues.push(`${name} has no type`);
  else if (!types.includes(entry.type)) {
    issues.push(`${name} type ${JSON.stringify(entry.type)} is not one Ideogram knows there`);
  }
  if (typeof entry.desc !== "string" || !entry.desc.trim()) issues.push(`${name} has no desc`);
  const extra = Object.keys(entry).filter((key) => !ENTRY_KEYS.includes(key));
  if (extra.length > 0) issues.push(`${name} has ${extra.join(", ")}: only type and desc`);
  else if (outOfOrder(entry, ENTRY_KEYS)) issues.push(`${name} keys out of order: type, desc`);
  return issues;
}

function instructionIssues(data: JsonObject): string[] {
  const issues: string[] = [];
  const beside = Object.keys(data).filter((key) => key !== INSTRUCTION_KEY);
  if (beside.length > 0) issues.push(`${beside.join(", ")} beside ${INSTRUCTION_KEY}`);
  const instruction = data[INSTRUCTION_KEY];
  if (!isObject(instruction)) return [...issues, `${INSTRUCTION_KEY} is not an object`];

  const summary = instruction[SUMMARY_KEY];
  if (!(SUMMARY_KEY in instruction)) issues.push(`Missing ${SUMMARY_KEY}`);
  else if (typeof summary !== "string" || !summary.trim()) issues.push(`Empty ${SUMMARY_KEY}`);
  for (const list of INSTRUCTION_LIST_KEYS) {
    const entries = instruction[list];
    if (!(list in instruction)) issues.push(`Missing ${list}`);
    else if (!Array.isArray(entries)) issues.push(`${list} is not a list`);
    else issues.push(...entries.flatMap((entry, index) => entryIssues(entry, index, list)));
  }
  const unknown = Object.keys(instruction).filter((key) => !INSTRUCTION_KEYS.includes(key));
  if (unknown.length > 0) issues.push(`Unknown ${unknown.join(", ")} in ${INSTRUCTION_KEY}`);
  if (outOfOrder(instruction, INSTRUCTION_KEYS)) {
    issues.push(`Keys out of order: ${INSTRUCTION_KEYS.join(", ")}`);
  }
  return issues;
}

function lengthIssue(data: JsonObject, lost: string): string[] {
  const length = JSON.stringify(data).length;
  if (length <= PROMPT_CHAR_LIMIT) return [];
  const count = (n: number) => n.toLocaleString("en-US");
  return [
    `${count(length)} characters as compact JSON, over Ideogram's ${count(PROMPT_CHAR_LIMIT)}: ` +
      `${lost} may be lost`,
  ];
}

/**
 * What Ideogram would read differently than intended: it takes JSON without the required fields
 * as plain text, and drops what runs past its prompt limit. Empty for anything that is not an
 * Ideogram caption or edit instruction, or does not parse.
 */
export function ideogramIssues(text: string): string[] {
  const data = parseObject(text);
  if (data !== null && INSTRUCTION_KEY in data) {
    return [...instructionIssues(data), ...lengthIssue(data, "the last entries")];
  }
  if (data !== null && DESCRIPTION_KEY in data) {
    return [...captionIssues(data), ...lengthIssue(data, "the last elements")];
  }
  return [];
}

/**
 * What a preview shows of a caption: an Ideogram caption's description or an edit instruction's
 * summary, else the caption as is.
 */
export function captionPreviewText(text: string): string {
  const data = parseObject(text);
  const instruction = data?.[INSTRUCTION_KEY];
  const summary = isObject(instruction) ? instruction[SUMMARY_KEY] : data?.[DESCRIPTION_KEY];
  return typeof summary === "string" && summary.trim() ? summary.trim() : text;
}

const BOX_COLORS = 8;

/** The `--bbox-N` theme colour of an element's box: the palette taken in turn. */
export function ideogramBoxColor(index: number): string {
  return `var(--bbox-${(index % BOX_COLORS) + 1})`;
}

/** One element's box on Ideogram's 0-1000 grid, top-left origin. */
export interface IdeogramBox {
  /** The element's place in `elements`, so the overlay numbers match the JSON. */
  index: number;
  top: number;
  left: number;
  bottom: number;
  right: number;
  /** Optional description for hover tooltips on interactive boxes. */
  desc?: string;
}

export type IdeogramBoxBounds = Pick<IdeogramBox, "top" | "left" | "bottom" | "right">;

function gridValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1000, Math.max(0, value))
    : null;
}

/** A written `bbox` as an upright box on the grid, or `null` when it is no box. */
export function boxBounds(bbox: unknown): IdeogramBoxBounds | null {
  if (!Array.isArray(bbox) || bbox.length !== 4) return null;
  const [y1, x1, y2, x2] = bbox.map(gridValue);
  if (y1 === null || x1 === null || y2 === null || x2 === null) return null;
  return {
    top: Math.min(y1, y2),
    left: Math.min(x1, x2),
    bottom: Math.max(y1, y2),
    right: Math.max(x1, x2),
  };
}

/**
 * The boxed elements of an Ideogram caption; a bbox is [y_min, x_min, y_max, x_max]. `null` while
 * the JSON does not parse, as when a key is half typed, so a viewer can keep the last boxes up.
 */
export function ideogramBoxes(text: string): IdeogramBox[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const layout = isObject(data) && DESCRIPTION_KEY in data ? data[LAYOUT_KEY] : null;
  const elements = isObject(layout) ? layout.elements : null;
  if (!Array.isArray(elements)) return [];

  const boxes: IdeogramBox[] = [];
  elements.forEach((element: unknown, index) => {
    const bounds = isObject(element) ? boxBounds(element.bbox) : null;
    if (!isObject(element) || !bounds) return;
    const desc =
      typeof element.desc === "string" && element.desc.trim() ? element.desc.trim() : undefined;
    boxes.push({
      index,
      ...bounds,
      ...(desc ? { desc } : {}),
    });
  });
  return boxes;
}

/** Scans past a JSON string starting at its opening quote, returning the closing quote index. */
function scanJsonStringEnd(text: string, openQuote: number): number {
  let i = openQuote + 1;
  while (i < text.length) {
    if (text[i] === "\\") {
      i += 2;
      continue;
    }
    if (text[i] === '"') return i;
    i += 1;
  }
  return text.length - 1;
}

/** Scans past a JSON `[...]` or `{...}` starting at its opening delimiter. */
function scanJsonContainerEnd(text: string, openIndex: number): number {
  const open = text[openIndex];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      i = scanJsonStringEnd(text, i);
    } else if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function skipWs(text: string, index: number): number {
  let i = index;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

/** Finds the `[start, end]` character range of a property value inside a JSON object span. */
function findObjectPropertyValueRange(
  text: string,
  objStart: number,
  objEnd: number,
  keyName: string,
): [number, number] | null {
  let i = skipWs(text, objStart + 1);
  while (i < objEnd) {
    if (text[i] !== '"') return null;
    const keyEnd = scanJsonStringEnd(text, i);
    const key = text.slice(i + 1, keyEnd);
    i = skipWs(text, keyEnd + 1);
    if (text[i] !== ":") return null;
    const valueStart = skipWs(text, i + 1);
    let valueEnd: number;
    const ch = text[valueStart];
    if (ch === "{" || ch === "[") {
      valueEnd = scanJsonContainerEnd(text, valueStart);
      if (valueEnd < 0) return null;
    } else if (ch === '"') {
      valueEnd = scanJsonStringEnd(text, valueStart);
    } else {
      valueEnd = valueStart;
      while (valueEnd < objEnd && text[valueEnd] !== "," && text[valueEnd] !== "}") {
        valueEnd += 1;
      }
      valueEnd -= 1;
      while (valueEnd > valueStart && /\s/.test(text[valueEnd])) valueEnd -= 1;
    }
    if (key === keyName) return [valueStart, valueEnd + 1];
    i = skipWs(text, valueEnd + 1);
    if (text[i] === ",") i = skipWs(text, i + 1);
    else break;
  }
  return null;
}

/** Locates the `[start, end]` slice of the `elements[targetIndex]` object inside an array span. */
function findArrayItemRange(
  text: string,
  arrStart: number,
  arrEnd: number,
  targetIndex: number,
): [number, number] | null {
  let i = skipWs(text, arrStart + 1);
  let idx = 0;
  while (i < arrEnd && text[i] !== "]") {
    const itemStart = i;
    const ch = text[itemStart];
    let itemEnd: number;
    if (ch === "{" || ch === "[") {
      itemEnd = scanJsonContainerEnd(text, itemStart);
      if (itemEnd < 0) return null;
    } else if (ch === '"') {
      itemEnd = scanJsonStringEnd(text, itemStart);
    } else {
      itemEnd = itemStart;
      while (itemEnd < arrEnd && text[itemEnd] !== "," && text[itemEnd] !== "]") {
        itemEnd += 1;
      }
      itemEnd -= 1;
    }
    if (idx === targetIndex) return [itemStart, itemEnd + 1];
    idx += 1;
    i = skipWs(text, itemEnd + 1);
    if (text[i] === ",") i = skipWs(text, i + 1);
    else break;
  }
  return null;
}

/** Bounds as a `bbox` is written: whole numbers on the grid, at least one apart. */
export function gridCoords(bounds: IdeogramBoxBounds): [number, number, number, number] {
  const clampInt = (n: number) => Math.min(1000, Math.max(0, Math.round(n)));
  const yMin = clampInt(Math.min(bounds.top, bounds.bottom));
  const xMin = clampInt(Math.min(bounds.left, bounds.right));
  const yMax = Math.max(Math.min(1000, yMin + 1), clampInt(Math.max(bounds.top, bounds.bottom)));
  const xMax = Math.max(Math.min(1000, xMin + 1), clampInt(Math.max(bounds.left, bounds.right)));
  const safeYMin = Math.min(yMin, yMax - 1);
  const safeXMin = Math.min(xMin, xMax - 1);
  return [safeYMin, safeXMin, yMax, xMax];
}

/**
 * Replaces the `bbox` array of `elements[elementIndex]` in an Ideogram JSON caption while
 * preserving surrounding formatting, indentation, and key order.
 */
export function updateIdeogramBox(
  text: string,
  elementIndex: number,
  bounds: IdeogramBoxBounds,
): string | null {
  const data = parseObject(text);
  if (!data || !(DESCRIPTION_KEY in data)) return null;
  const layout = data[LAYOUT_KEY];
  if (!isObject(layout) || !Array.isArray(layout.elements)) return null;
  const target = layout.elements[elementIndex];
  if (!isObject(target) || !("bbox" in target)) return null;

  const coords = gridCoords(bounds);
  const replacement = `[${coords.join(", ")}]`;

  const rootStart = text.indexOf("{");
  const rootEnd = rootStart >= 0 ? scanJsonContainerEnd(text, rootStart) : -1;
  if (rootStart >= 0 && rootEnd > rootStart) {
    const layoutRange = findObjectPropertyValueRange(text, rootStart, rootEnd, LAYOUT_KEY);
    if (layoutRange && text[layoutRange[0]] === "{") {
      const elementsRange = findObjectPropertyValueRange(
        text,
        layoutRange[0],
        layoutRange[1] - 1,
        "elements",
      );
      if (elementsRange && text[elementsRange[0]] === "[") {
        const itemRange = findArrayItemRange(
          text,
          elementsRange[0],
          elementsRange[1] - 1,
          elementIndex,
        );
        if (itemRange && text[itemRange[0]] === "{") {
          const bboxRange = findObjectPropertyValueRange(
            text,
            itemRange[0],
            itemRange[1] - 1,
            "bbox",
          );
          if (bboxRange) {
            return `${text.slice(0, bboxRange[0])}${replacement}${text.slice(bboxRange[1])}`;
          }
        }
      }
    }
  }

  target.bbox = coords;
  return JSON.stringify(data, null, 2);
}
