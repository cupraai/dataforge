/** Ideogram 4.x JSON captions: https://docs.ideogram.ai/prompting/json-prompting */
const DESCRIPTION_KEY = "high_level_description";
const LAYOUT_KEY = "compositional_deconstruction";
/** Ideogram reads its top-level keys in this order. */
const TOP_LEVEL_KEYS = [DESCRIPTION_KEY, "style_description", LAYOUT_KEY];
const LAYOUT_KEYS = ["background", "elements"];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * What Ideogram would read differently than intended: it takes JSON without the required fields
 * as plain text. Empty for anything that is not an Ideogram caption, or does not parse.
 */
export function ideogramCaptionIssues(text: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!isObject(data) || !TOP_LEVEL_KEYS.some((key) => key in data)) return [];

  const issues = [DESCRIPTION_KEY, LAYOUT_KEY]
    .filter((key) => !(key in data))
    .map((key) => `Missing ${key}`);
  const layout = data[LAYOUT_KEY];
  if (isObject(layout)) {
    for (const key of LAYOUT_KEYS) {
      if (!(key in layout)) issues.push(`Missing ${LAYOUT_KEY}.${key}`);
    }
  } else if (LAYOUT_KEY in data) {
    issues.push(`${LAYOUT_KEY} is not an object`);
  }

  const present = Object.keys(data).filter((key) => TOP_LEVEL_KEYS.includes(key));
  const expected = TOP_LEVEL_KEYS.filter((key) => present.includes(key));
  if (present.join() !== expected.join()) {
    issues.push(`Keys out of order: ${expected.join(", ")}`);
  }
  return issues;
}

/** What a preview shows of a caption: an Ideogram caption's description, else the caption as is. */
export function captionPreviewText(text: string): string {
  if (!text.trimStart().startsWith("{")) return text;
  try {
    const data: unknown = JSON.parse(text);
    if (isObject(data)) {
      const description = data[DESCRIPTION_KEY];
      if (typeof description === "string" && description.trim()) return description.trim();
    }
  } catch {
    // Broken JSON previews as written.
  }
  return text;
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
  if (!isObject(data)) return [];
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
