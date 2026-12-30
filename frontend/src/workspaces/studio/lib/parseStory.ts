/** Reads a pasted list or Markdown story into Studio parts and titled prompts. */
import { MAX_STUDIO_TEXT_LENGTH, MAX_STUDIO_TITLE_LENGTH } from "@/shared/constants";
import type { ComfyMediaKind, StudioReference } from "@/shared/types";
import { plugMentions } from "./newStory";
import type { SlotGroup } from "./slots";
import { newPart, newPrompt, type Item } from "./story";

export interface ParsedPrompt {
  title: string;
  text: string;
}

export interface ParsedSection {
  /** Null for prompts appearing before any chapter heading. */
  part: string | null;
  prompts: ParsedPrompt[];
}

export interface ParsedStory {
  mode: "markdown" | "paragraphs";
  sections: ParsedSection[];
}

export interface DetectedTag {
  /** Canonical tag text as written in model prompts, e.g. "<Picture 1>". */
  tag: string;
  kind: ComfyMediaKind;
  number: number;
  promptCount: number;
}

interface Heading {
  id: number;
  level: number;
  text: string;
}

type Block =
  | { kind: "heading"; heading: Heading }
  | { kind: "fence"; text: string }
  | { kind: "hr" }
  | { kind: "paragraph"; text: string };

interface PositionedBody {
  headings: readonly Heading[];
  text: string;
}

const HEADING_LINE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const THEMATIC_BREAK = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LEADING_SCENE_NUMBER = /^\d+[.)]\s+(?=\S)/;
const MEDIA_TAG_PATTERN = /<(Picture|Video|Audio)\s+(\d+)>/gi;
const WORD_CHAR = /^[\p{L}\p{N}_]/u;

const TAG_KIND: Record<string, ComfyMediaKind> = {
  picture: "image",
  video: "video",
  audio: "audio",
};

const TAG_WORD: Record<ComfyMediaKind, string> = {
  image: "Picture",
  video: "Video",
  audio: "Audio",
};

const KIND_ORDER: readonly ComfyMediaKind[] = ["image", "video", "audio"];

function normalizeLineEndings(raw: string): string {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

function cleanHeading(raw: string): string {
  return raw.replace(/[ \t]+#+[ \t]*$/, "").trim();
}

function cleanSceneTitle(raw: string): string {
  return raw.replace(LEADING_SCENE_NUMBER, "").trim().slice(0, MAX_STUDIO_TITLE_LENGTH);
}

function clampPartName(raw: string): string {
  return raw.trim().slice(0, MAX_STUDIO_TITLE_LENGTH);
}

function clampPromptText(raw: string): string {
  return raw.trim().slice(0, MAX_STUDIO_TEXT_LENGTH);
}

function fenceOpen(line: string): { char: "`" | "~"; length: number } | null {
  const match = FENCE_OPEN.exec(line);
  if (!match) return null;
  const [, marker, info] = match;
  const char = marker[0] as "`" | "~";
  // CommonMark: backtick info strings cannot contain backticks (that is inline code).
  if (char === "`" && info.includes("`")) return null;
  return { char, length: marker.length };
}

function isFenceClose(line: string, char: "`" | "~", minLength: number): boolean {
  const trimmed = line.replace(/^ {0,3}/, "").replace(/[ \t]+$/, "");
  return trimmed.length >= minLength && trimmed === char.repeat(trimmed.length);
}

function tokenizeMarkdown(normalized: string): Block[] {
  const lines = normalized.split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let nextHeadingId = 1;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const text = paragraph.join("\n").trim();
    if (text) blocks.push({ kind: "paragraph", text });
    paragraph = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const open = fenceOpen(line);
    if (open) {
      flushParagraph();
      const body: string[] = [];
      for (index += 1; index < lines.length; index += 1) {
        if (isFenceClose(lines[index], open.char, open.length)) break;
        body.push(lines[index]);
      }
      const text = body.join("\n").trim();
      if (text) blocks.push({ kind: "fence", text });
      continue;
    }

    if (line.trim() === "") {
      flushParagraph();
      continue;
    }

    const heading = HEADING_LINE.exec(line);
    if (heading) {
      flushParagraph();
      const text = cleanHeading(heading[2] ?? "");
      if (text) {
        blocks.push({
          kind: "heading",
          heading: { id: nextHeadingId, level: heading[1].length, text },
        });
        nextHeadingId += 1;
      }
      continue;
    }

    if (THEMATIC_BREAK.test(line)) {
      flushParagraph();
      blocks.push({ kind: "hr" });
      continue;
    }

    paragraph.push(line);
  }

  flushParagraph();
  return blocks;
}

function pushHeading(stack: readonly Heading[], next: Heading): Heading[] {
  return [...stack.filter((entry) => entry.level < next.level), next];
}

function parentHeadingLevel(entries: readonly PositionedBody[]): number | null {
  let deepest: number | null = null;
  for (const { headings } of entries) {
    for (let index = 0; index < headings.length - 1; index += 1) {
      const { level } = headings[index];
      if (deepest === null || level > deepest) deepest = level;
    }
  }
  return deepest;
}

function buildSections(
  entries: readonly { part: Heading | null; title: string; text: string }[],
): ParsedSection[] {
  const sections: ParsedSection[] = [];
  let currentPartId: number | null = null;

  for (const entry of entries) {
    const text = clampPromptText(entry.text);
    if (!text) continue;
    const partId = entry.part?.id ?? null;
    if (sections.length === 0 || partId !== currentPartId) {
      sections.push({
        part: entry.part ? clampPartName(entry.part.text) : null,
        prompts: [],
      });
      currentPartId = partId;
    }
    sections[sections.length - 1].prompts.push({
      title: entry.title ? cleanSceneTitle(entry.title) : "",
      text,
    });
  }

  return sections.filter((section) => section.prompts.length > 0);
}

function parseFencedMarkdown(blocks: readonly Block[]): ParsedSection[] {
  let stack: Heading[] = [];
  const entries: PositionedBody[] = [];

  for (const block of blocks) {
    if (block.kind === "heading") {
      stack = pushHeading(stack, block.heading);
    } else if (block.kind === "fence") {
      entries.push({ headings: stack, text: block.text });
    }
  }

  if (entries.length === 0) return [];

  const partLevel = parentHeadingLevel(entries);
  if (partLevel !== null) {
    return buildSections(
      entries.map(({ headings, text }) => {
        const part = headings.find((entry) => entry.level === partLevel) ?? null;
        const scene = [...headings].reverse().find((entry) => entry.level > partLevel) ?? null;
        return { part, title: scene?.text ?? "", text };
      }),
    );
  }

  const counts = new Map<number, number>();
  for (const { headings } of entries) {
    const leaf = headings.at(-1);
    if (leaf) counts.set(leaf.id, (counts.get(leaf.id) ?? 0) + 1);
  }
  const headingsAreParts = [...counts.values()].some((count) => count > 1);

  return buildSections(
    entries.map(({ headings, text }) => {
      const leaf = headings.at(-1) ?? null;
      return headingsAreParts
        ? { part: leaf, title: "", text }
        : { part: null, title: leaf?.text ?? "", text };
    }),
  );
}

function parseHeadingMarkdown(blocks: readonly Block[]): ParsedSection[] {
  let stack: Heading[] = [];
  const entries: PositionedBody[] = [];

  for (const block of blocks) {
    if (block.kind === "heading") {
      stack = pushHeading(stack, block.heading);
    } else if (block.kind === "paragraph") {
      entries.push({ headings: stack, text: block.text });
    }
  }

  if (entries.length === 0) return [];

  const partLevel = parentHeadingLevel(entries);
  if (partLevel !== null) {
    // Merge paragraphs under the same scene heading; drop intro prose above the chapter level.
    const grouped: { part: Heading | null; scene: Heading | null; paragraphs: string[] }[] = [];
    for (const { headings, text } of entries) {
      const part = headings.find((entry) => entry.level === partLevel) ?? null;
      const scene = [...headings].reverse().find((entry) => entry.level > partLevel) ?? null;
      if (!part && !scene) continue;
      const previous = grouped.at(-1);
      if (scene && previous && previous.scene?.id === scene.id) {
        previous.paragraphs.push(text);
      } else {
        grouped.push({ part, scene, paragraphs: [text] });
      }
    }
    return buildSections(
      grouped.map(({ part, scene, paragraphs }) => ({
        part,
        title: scene?.text ?? "",
        text: paragraphs.join("\n\n"),
      })),
    );
  }

  const counts = new Map<number, number>();
  for (const { headings } of entries) {
    const leaf = headings.at(-1);
    if (leaf) counts.set(leaf.id, (counts.get(leaf.id) ?? 0) + 1);
  }
  const headingsAreParts = [...counts.values()].some((count) => count > 1);

  return buildSections(
    entries.map(({ headings, text }) => {
      const leaf = headings.at(-1) ?? null;
      return headingsAreParts
        ? { part: leaf, title: "", text }
        : { part: null, title: leaf?.text ?? "", text };
    }),
  );
}

/** Parses plain paragraphs or a Markdown story with chapters, scenes, and fenced prompts. */
export function parseStory(raw: string): ParsedStory {
  const normalized = normalizeLineEndings(raw);
  const blocks = tokenizeMarkdown(normalized);
  const hasFence = blocks.some((block) => block.kind === "fence");
  const hasHeading = blocks.some((block) => block.kind === "heading");

  if (!hasFence && !hasHeading) {
    const prompts = normalized
      .split(/\n\s*\n/)
      .map(clampPromptText)
      .filter(Boolean)
      .map((text): ParsedPrompt => ({ title: "", text }));
    return {
      mode: "paragraphs",
      sections: prompts.length > 0 ? [{ part: null, prompts }] : [],
    };
  }

  const sections = hasFence ? parseFencedMarkdown(blocks) : parseHeadingMarkdown(blocks);
  return { mode: "markdown", sections };
}

export function parsedStoryCounts(parsed: ParsedStory): {
  prompts: number;
  parts: number;
  items: number;
  structured: boolean;
} {
  let prompts = 0;
  let parts = 0;
  let hasTitled = false;
  for (const section of parsed.sections) {
    if (section.part !== null) parts += 1;
    prompts += section.prompts.length;
    if (section.prompts.some((prompt) => prompt.title !== "")) hasTitled = true;
  }
  return {
    prompts,
    parts,
    items: prompts + parts,
    structured: parts > 0 || hasTitled,
  };
}

function canonicalTag(kind: ComfyMediaKind, number: number): string {
  return `<${TAG_WORD[kind]} ${number}>`;
}

/** Numbered media tags such as `<Picture 1>` found across all parsed prompts. */
export function findMediaTags(parsed: ParsedStory): DetectedTag[] {
  const found = new Map<string, DetectedTag>();
  for (const section of parsed.sections) {
    for (const prompt of section.prompts) {
      const seenInPrompt = new Set<string>();
      for (const match of prompt.text.matchAll(MEDIA_TAG_PATTERN)) {
        const kind = TAG_KIND[match[1].toLowerCase()];
        const number = Number(match[2]);
        if (!kind || !Number.isInteger(number) || number < 1) continue;
        const tag = canonicalTag(kind, number);
        if (seenInPrompt.has(tag)) continue;
        seenInPrompt.add(tag);
        const existing = found.get(tag);
        if (existing) existing.promptCount += 1;
        else found.set(tag, { tag, kind, number, promptCount: 1 });
      }
    }
  }
  return [...found.values()].sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.number - b.number,
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

function closestNameOnLine(
  line: string,
  tagStart: number,
  tagEnd: number,
  candidates: readonly StudioReference[],
): StudioReference | null {
  if (candidates.length === 0) return null;
  const byName = new Map(candidates.map((entry) => [entry.name.toLowerCase(), entry]));
  const names = candidates
    .map(({ name }) => name)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])(${names.join("|")})(?![\\p{L}\\p{N}_])`, "giu");

  let best: { reference: StudioReference; distance: number; before: boolean } | null = null;
  for (const match of line.matchAll(pattern)) {
    const start = match.index;
    const end = start + match[0].length;
    if (start < tagEnd && end > tagStart) continue;
    const reference = byName.get(match[1].toLowerCase());
    if (!reference) continue;
    const before = end <= tagStart;
    const distance = before ? tagStart - end : start - tagEnd;
    if (
      !best ||
      distance < best.distance ||
      (distance === best.distance && before && !best.before)
    ) {
      best = { reference, distance, before };
    }
  }
  return best?.reference ?? null;
}

/**
 * Matches each detected `<Picture N>` / `<Video N>` / `<Audio N>` tag to a shelf reference id.
 * Prefers a reference name appearing on the same line as the tag (e.g. `Mara from <Picture 1>`),
 * then falls back to the unclaimed Nth reference of that kind on the shelf.
 */
export function guessTagMapping(
  parsed: ParsedStory,
  tags: readonly DetectedTag[],
  references: readonly StudioReference[],
): Record<string, string> {
  if (tags.length === 0 || references.length === 0) return {};

  const byKind = new Map<ComfyMediaKind, StudioReference[]>();
  for (const reference of references) {
    const list = byKind.get(reference.kind) ?? [];
    list.push(reference);
    byKind.set(reference.kind, list);
  }

  const votes = new Map<string, Map<string, number>>();
  for (const section of parsed.sections) {
    for (const prompt of section.prompts) {
      for (const line of prompt.text.split("\n")) {
        for (const match of line.matchAll(MEDIA_TAG_PATTERN)) {
          const kind = TAG_KIND[match[1].toLowerCase()];
          const number = Number(match[2]);
          if (!kind || !Number.isInteger(number) || number < 1) continue;
          const tag = canonicalTag(kind, number);
          const candidates = byKind.get(kind);
          if (!candidates || candidates.length === 0) continue;
          const matched = closestNameOnLine(
            line,
            match.index,
            match.index + match[0].length,
            candidates,
          );
          if (!matched) continue;
          let tally = votes.get(tag);
          if (!tally) votes.set(tag, (tally = new Map()));
          tally.set(matched.id, (tally.get(matched.id) ?? 0) + 1);
        }
      }
    }
  }

  const mapping: Record<string, string> = {};
  const claimed = new Set<string>();

  // Pass 1: assign tags with line-context name matches, strongest unambiguous votes first.
  const ranked = tags
    .flatMap((entry) => {
      const tally = votes.get(entry.tag);
      if (!tally) return [];
      const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]);
      if (sorted.length > 1 && sorted[0][1] === sorted[1][1]) return [];
      return [{ tag: entry.tag, refId: sorted[0][0], score: sorted[0][1] }];
    })
    .sort((a, b) => b.score - a.score);

  for (const { tag, refId } of ranked) {
    if (claimed.has(refId)) continue;
    mapping[tag] = refId;
    claimed.add(refId);
  }

  // Pass 2: shelf-order fallback for remaining tags whose Nth reference is unclaimed.
  for (const entry of tags) {
    if (mapping[entry.tag]) continue;
    const positional = byKind.get(entry.kind)?.[entry.number - 1];
    if (positional && !claimed.has(positional.id)) {
      mapping[entry.tag] = positional.id;
      claimed.add(positional.id);
    }
  }

  return mapping;
}

/** Rewrites mapped `<Picture N>` / `<Video N>` / `<Audio N>` tags to `@Reference` mentions. */
export function applyTagMapping(
  text: string,
  tagMapping: Readonly<Record<string, string>>,
  references: readonly StudioReference[],
): string {
  const byId = new Map(references.map((reference) => [reference.id, reference]));
  return text.replace(
    MEDIA_TAG_PATTERN,
    (whole, rawWord: string, rawNumber: string, offset: number, full: string) => {
      const kind = TAG_KIND[rawWord.toLowerCase()];
      const number = Number(rawNumber);
      if (!kind || !Number.isInteger(number) || number < 1) return whole;
      const refId = tagMapping[canonicalTag(kind, number)];
      const reference = refId ? byId.get(refId) : undefined;
      if (!reference) return whole;
      const after = full.slice(offset + whole.length);
      const pad = WORD_CHAR.test(after) ? " " : "";
      return `@${reference.name}${pad}`;
    },
  );
}

/** Turns a parsed story into Studio parts and prompts with references plugged in. */
export function itemsFromParsedStory(
  parsed: ParsedStory,
  {
    workflowId,
    groups,
    references,
    tagMapping = {},
  }: {
    workflowId: string;
    groups: readonly SlotGroup[];
    references: readonly StudioReference[];
    tagMapping?: Readonly<Record<string, string>>;
  },
): Item[] {
  const items: Item[] = [];
  for (const section of parsed.sections) {
    if (section.part !== null) items.push(newPart(section.part));
    for (const entry of section.prompts) {
      const text = clampPromptText(applyTagMapping(entry.text, tagMapping, references));
      if (!text) continue;
      items.push(plugMentions(newPrompt(workflowId, text, entry.title), groups, references));
    }
  }
  return items;
}
