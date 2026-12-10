/** Ideogram 4.x JSON captions: https://docs.ideogram.ai/prompting/json-prompting */
const DESCRIPTION_KEY = "high_level_description";
const STYLE_KEY = "style_description";
const LAYOUT_KEY = "compositional_deconstruction";
/** Ideogram reads its top-level keys in this order. */
const TOP_LEVEL_KEYS = [DESCRIPTION_KEY, STYLE_KEY, LAYOUT_KEY];
const LAYOUT_KEYS = ["background", "elements"];
const MAX_IMAGE_PALETTE = 16;
const MAX_ELEMENT_PALETTE = 5;
/** Ideogram 4.5 and 4.6 read this much of a prompt; past it the last elements are lost. */
const PROMPT_CHAR_LIMIT = 10_000;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseObject(text: string): Record<string, unknown> | null {
  if (!text.trimStart().startsWith("{")) return null;
  try {
    const data: unknown = JSON.parse(text);
    return isObject(data) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Whether a caption is an Ideogram caption: a JSON object with a description. The other
 * required fields are checked by {@link ideogramCaptionIssues}, not needed to be detected.
 */
export function isIdeogramCaption(text: string): boolean {
  const data = parseObject(text);
  return data !== null && DESCRIPTION_KEY in data;
}

function paletteIssue(value: unknown, limit: number, owner: string): string | null {
  if (!Array.isArray(value)) return `${owner} color_palette is not a list`;
  if (value.length > limit)
    return `${owner} color_palette has ${value.length} colors, over ${limit}`;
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

function layoutIssues(data: Record<string, unknown>): string[] {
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

/**
 * What Ideogram would read differently than intended: it takes JSON without the required fields
 * as plain text, and drops what runs past its prompt limit. Empty for anything that is not an
 * Ideogram caption, or does not parse.
 */
export function ideogramCaptionIssues(text: string): string[] {
  const data = parseObject(text);
  if (data === null || !(DESCRIPTION_KEY in data)) return [];

  const issues: string[] = [];
  const description = data[DESCRIPTION_KEY];
  if (typeof description !== "string" || !description.trim()) {
    issues.push(`Empty ${DESCRIPTION_KEY}`);
  }
  if (STYLE_KEY in data) issues.push(...styleIssues(data[STYLE_KEY]));
  issues.push(...layoutIssues(data));

  const present = Object.keys(data).filter((key) => TOP_LEVEL_KEYS.includes(key));
  const expected = TOP_LEVEL_KEYS.filter((key) => present.includes(key));
  if (present.join() !== expected.join()) {
    issues.push(`Keys out of order: ${expected.join(", ")}`);
  }
  const length = JSON.stringify(data).length;
  if (length > PROMPT_CHAR_LIMIT) {
    issues.push(
      `${length.toLocaleString("en-US")} characters as compact JSON, over Ideogram's ` +
        `${PROMPT_CHAR_LIMIT.toLocaleString("en-US")}: the last elements may be lost`,
    );
  }
  return issues;
}

/**
 * Whether the editor treats a caption as Ideogram's: detected, or still naming the description
 * while a key is half typed and the JSON does not parse.
 */
export function editsAsIdeogramCaption(text: string): boolean {
  return (
    isIdeogramCaption(text) ||
    (text.trimStart().startsWith("{") && text.includes(`"${DESCRIPTION_KEY}"`))
  );
}

/** What a preview shows of a caption: an Ideogram caption's description, else the caption as is. */
export function captionPreviewText(text: string): string {
  const description = parseObject(text)?.[DESCRIPTION_KEY];
  return typeof description === "string" && description.trim() ? description.trim() : text;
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
}

function gridValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1000, Math.max(0, value))
    : null;
}

/** The boxed elements of a parsed Ideogram caption; a bbox is [y_min, x_min, y_max, x_max]. */
export function ideogramBoxes(text: string): IdeogramBox[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!isObject(data) || !(DESCRIPTION_KEY in data)) return [];
  const layout = data[LAYOUT_KEY];
  const elements = isObject(layout) ? layout.elements : null;
  if (!Array.isArray(elements)) return [];

  const boxes: IdeogramBox[] = [];
  elements.forEach((element: unknown, index) => {
    if (!isObject(element) || !Array.isArray(element.bbox) || element.bbox.length !== 4) return;
    const [y1, x1, y2, x2] = element.bbox.map(gridValue);
    if (y1 === null || x1 === null || y2 === null || x2 === null) return;
    boxes.push({
      index,
      top: Math.min(y1, y2),
      left: Math.min(x1, x2),
      bottom: Math.max(y1, y2),
      right: Math.max(x1, x2),
    });
  });
  return boxes;
}
