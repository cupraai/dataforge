export type CaptionDiffKind = "same" | "removed" | "added";

export interface CaptionDiffSegment {
  kind: CaptionDiffKind;
  text: string;
  /** Unchanged; the "…" line `collapseDiffLines` puts in place of hidden lines. */
  gap?: boolean;
}

/** Above this many LCS cells the changed middle is shown as one removal and one addition. */
export const WORD_DIFF_CELL_LIMIT = 250_000;

/** Below this share of surviving words a change reads as a rewrite, not confetti. */
const REWRITE_SHARED_WORDS = 0.3;

interface Token {
  /** Whitespace before the token. Carried along, never aligned on. */
  lead: string;
  /** A word, or one punctuation mark, so a tag list differs by tag rather than by "tag,". */
  text: string;
}

const TOKEN_PATTERN = /(\s*)([\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]|$)/gu;
const WORD_PATTERN = /[\p{L}\p{N}_]+/gu;

/** Ends with an empty token that holds the trailing whitespace. */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    tokens.push({ lead: match[1], text: match[2] });
    if (match[2] === "") break;
  }
  return tokens;
}

function isWord(token: Token): boolean {
  return /^[\p{L}\p{N}_]/u.test(token.text);
}

type Op =
  | { kind: "same"; before: Token; after: Token }
  | { kind: "removed" | "added"; token: Token };

/**
 * Word-level diff of two captions, as runs of unchanged, removed and added text. Text of several
 * lines is paired by lines first, so an added or removed line shows as that whole line.
 */
export function diffCaptionWords(before: string, after: string): CaptionDiffSegment[] {
  if (before === after) return before ? [{ kind: "same", text: before }] : [];
  const byLines = before.includes("\n") || after.includes("\n") ? diffLines(before, after) : null;
  return splitSwapsAtLineBreaks(byLines ?? diffWords(before, after));
}

function diffWords(before: string, after: string): CaptionDiffSegment[] {
  if (before === after) return before ? [{ kind: "same", text: before }] : [];

  const a = tokenize(before);
  const b = tokenize(after);

  let start = 0;
  while (start < a.length && start < b.length && a[start].text === b[start].text) start += 1;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end].text === b[b.length - 1 - end].text
  ) {
    end += 1;
  }

  const middleA = a.slice(start, a.length - end);
  const middleB = b.slice(start, b.length - end);
  const swap = (): Op[] => [
    ...middleA.map((token): Op => ({ kind: "removed", token })),
    ...middleB.map((token): Op => ({ kind: "added", token })),
  ];
  let middle: Op[];
  if ((middleA.length + 1) * (middleB.length + 1) > WORD_DIFF_CELL_LIMIT) {
    middle = swap();
  } else {
    middle = lcsOps(middleA, middleB);
    if (isRewrite(middle, middleA, middleB)) {
      const sharedEnds = [...a.slice(0, start), ...a.slice(a.length - end)];
      // Nothing but punctuation in common: both captions change as a whole.
      if (!sharedEnds.some(isWord)) {
        return [
          { kind: "removed", text: before },
          { kind: "added", text: after },
        ];
      }
      middle = swap();
    }
  }

  const ops: Op[] = [];
  for (let i = 0; i < start; i += 1) ops.push({ kind: "same", before: a[i], after: b[i] });
  ops.push(...middle);
  for (let i = end; i > 0; i -= 1) {
    ops.push({ kind: "same", before: a[a.length - i], after: b[b.length - i] });
  }
  slideChangesRight(ops);
  return mergeOps(ops);
}

/**
 * Pairs whole lines, then words inside each changed run of lines. Words alone align across line
 * breaks, so a removed line could show as the end of one line and the start of the next.
 * `null` with no lines to pair, or too many.
 */
function diffLines(before: string, after: string): CaptionDiffSegment[] | null {
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length < 2 && b.length < 2) return null;
  if ((a.length + 1) * (b.length + 1) > WORD_DIFF_CELL_LIMIT) return null;
  const ops: LineOp[] = lcsOps(a, b).map((op) =>
    op.kind === "same"
      ? { kind: "same", text: op.before.text }
      : { kind: op.kind, text: op.token.text },
  );
  slideLineRuns(ops);

  const segments: CaptionDiffSegment[] = [];
  const push = (segment: CaptionDiffSegment) => {
    const last = segments.at(-1);
    if (last?.kind === segment.kind) last.text += segment.text;
    else segments.push({ ...segment });
  };
  let removed = "";
  let added = "";
  const flush = () => {
    if (removed && added) diffWords(removed, added).forEach(push);
    else if (removed) push({ kind: "removed", text: removed });
    else if (added) push({ kind: "added", text: added });
    removed = "";
    added = "";
  };

  for (const op of ops) {
    if (op.kind === "same") {
      flush();
      push(op);
    } else if (op.kind === "removed") {
      removed += op.text;
    } else {
      added += op.text;
    }
  }
  flush();
  return segments;
}

type LineOp = CaptionDiffSegment;

/**
 * Moves each run of only added or only removed lines, where an equal line before or after it
 * allows, to start and end at its outermost indent: a removed JSON object then reads from `{` to
 * `},` instead of from one object's middle into the next one's. Ties keep the run where it is.
 */
function slideLineRuns(ops: LineOp[]): void {
  let start = 0;
  while (start < ops.length) {
    const { kind } = ops[start];
    let end = start;
    while (end < ops.length && ops[end].kind === kind) end += 1;
    const bounded =
      ops[start - 1]?.kind !== oppositeOf(kind) && ops[end]?.kind !== oppositeOf(kind);
    if (kind === "same" || !bounded) {
      start = end;
      continue;
    }
    // The run may move over unchanged lines and back over its own, never into another change.
    const free = (index: number) =>
      index >= 0 &&
      index < ops.length &&
      (ops[index].kind === "same" || (index >= start && index < end));
    let first = start;
    let last = end;
    while (free(first - 1) && ops[first - 1].text === ops[last - 1].text) {
      first -= 1;
      last -= 1;
    }
    let best = start;
    let bestScore = indentScore(ops, start, end);
    for (;;) {
      const score = indentScore(ops, first, last);
      if (score > bestScore) [best, bestScore] = [first, score];
      if (!free(last) || ops[last].text !== ops[first].text) break;
      first += 1;
      last += 1;
    }
    const length = end - start;
    for (let s = Math.min(best, start); s < Math.max(best, start) + length; s += 1) {
      ops[s] = { kind: s >= best && s < best + length ? kind : "same", text: ops[s].text };
    }
    start = Math.max(best, start) + length;
  }
}

function oppositeOf(kind: CaptionDiffKind): CaptionDiffKind | null {
  return kind === "removed" ? "added" : kind === "added" ? "removed" : null;
}

/** 2 when a run's first and last lines are its least indented, so it holds whole blocks. */
function indentScore(ops: LineOp[], start: number, end: number): number {
  const indents = ops
    .slice(start, end)
    .map((op) => (op.text.trim() ? (/^[^\S\r\n]*/.exec(op.text)?.[0].length ?? 0) : Infinity));
  const least = Math.min(...indents);
  return (indents[0] === least ? 1 : 0) + (indents.at(-1) === least ? 1 : 0);
}

const LINE_BREAK = /(\s*\n\s*)/;

/**
 * A changed stretch whose old and new text break their lines at the same places is shown line
 * by line, each line's words beside its replacement, rather than one block above the other.
 * The whole caption swapped stays one rewrite, which the view stacks.
 */
function splitSwapsAtLineBreaks(segments: CaptionDiffSegment[]): CaptionDiffSegment[] {
  if (segments.length <= 2) return segments;
  const result: CaptionDiffSegment[] = [];
  const push = (kind: CaptionDiffKind, text: string) => {
    if (!text) return;
    const last = result.at(-1);
    if (last?.kind === kind) last.text += text;
    else result.push({ kind, text });
  };
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const next = segments[index + 1];
    const removed = segment.kind === "removed" ? segment.text.split(LINE_BREAK) : [];
    const added = next?.kind === "added" ? next.text.split(LINE_BREAK) : [];
    const aligned =
      removed.length > 1 &&
      removed.length === added.length &&
      removed.every((part, k) => k % 2 === 0 || part === added[k]);
    if (!aligned) {
      push(segment.kind, segment.text);
      continue;
    }
    removed.forEach((part, k) => {
      if (k % 2 === 1) {
        push("same", part);
      } else {
        push("removed", part);
        push("added", added[k]);
      }
    });
    index += 1;
  }
  return result;
}

/** Each line keeps its break, so the lines join back into the text exactly. */
function splitLines(text: string): Token[] {
  return text.split(/(?<=\n)/).map((line) => ({ lead: "", text: line }));
}

/** Slides an equivalent one-sided change a token later, so whole sentences stay whole. */
function slideChangesRight(ops: Op[]): void {
  let start = 0;
  while (start < ops.length) {
    const first = ops[start];
    if (first.kind === "same") {
      start += 1;
      continue;
    }
    let end = start;
    while (end < ops.length && ops[end].kind === first.kind) end += 1;
    const next = ops[end];
    if (next?.kind !== "same") {
      start = end + 1;
      continue;
    }
    const moved = ops[start];
    if (moved.kind === "same" || moved.token.text !== next.before.text) {
      start = end;
      continue;
    }
    const removing = moved.kind === "removed";
    ops.splice(
      start,
      end - start + 1,
      removing
        ? { kind: "same", before: moved.token, after: next.after }
        : { kind: "same", before: next.before, after: moved.token },
      ...ops.slice(start + 1, end),
      { kind: moved.kind, token: removing ? next.before : next.after },
    );
    start += 1;
  }
}

function isRewrite(ops: Op[], a: Token[], b: Token[]): boolean {
  const fewer = Math.min(a.filter(isWord).length, b.filter(isWord).length);
  if (fewer === 0) return false;
  const shared = ops.filter((op) => op.kind === "same" && isWord(op.before)).length;
  return shared / fewer < REWRITE_SHARED_WORDS;
}

function lcsOps(a: Token[], b: Token[]): Op[] {
  const width = b.length + 1;
  // lengths[i * width + j]: LCS length of a[i:] and b[j:].
  const lengths = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lengths[i * width + j] =
        a[i].text === b[j].text
          ? lengths[(i + 1) * width + j + 1] + 1
          : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }

  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i].text === b[j].text) {
      ops.push({ kind: "same", before: a[i], after: b[j] });
      i += 1;
      j += 1;
    } else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) {
      ops.push({ kind: "removed", token: a[i] });
      i += 1;
    } else {
      ops.push({ kind: "added", token: b[j] });
      j += 1;
    }
  }
  for (; i < a.length; i += 1) ops.push({ kind: "removed", token: a[i] });
  for (; j < b.length; j += 1) ops.push({ kind: "added", token: b[j] });
  return ops;
}

/** Segments with removals first; shared whitespace stays unchanged for clean swaps. */
function mergeOps(ops: Op[]): CaptionDiffSegment[] {
  const segments: CaptionDiffSegment[] = [];
  let removed = "";
  let added = "";

  const push = (kind: CaptionDiffKind, text: string) => {
    if (!text) return;
    const last = segments.at(-1);
    if (last?.kind === kind) last.text += text;
    else segments.push({ kind, text });
  };
  /** Emits the pending change, then `tail`: text both sides have right after it. */
  const flush = (tail: string) => {
    let head = 0;
    const shortest = Math.min(removed.length, added.length);
    while (head < shortest && removed[head] === added[head] && isBlank(removed[head])) head += 1;
    push("same", removed.slice(0, head));
    removed = removed.slice(head);
    added = added.slice(head);

    // A one-sided change hands its edge space to the neighbour: "small " goes, not " small".
    const lone = removed && !added ? "removed" : added && !removed ? "added" : null;
    const text = removed || added;
    const edge = /^[^\S\r\n]+/.exec(text)?.[0] ?? "";
    if (lone && edge && edge.length < text.length && tail.startsWith(edge)) {
      push("same", edge);
      push(lone, text.slice(edge.length) + edge);
      push("same", tail.slice(edge.length));
    } else {
      push("removed", removed);
      push("added", added);
      push("same", tail);
    }
    removed = "";
    added = "";
  };

  for (const op of ops) {
    if (op.kind !== "same") {
      const text = op.token.lead + op.token.text;
      if (op.kind === "removed") removed += text;
      else added += text;
    } else if (op.before.lead === op.after.lead) {
      flush(op.before.lead + op.before.text);
    } else {
      removed += op.before.lead;
      added += op.after.lead;
      flush(op.before.text);
    }
  }
  flush("");
  return segments;
}

function isBlank(text: string): boolean {
  return text.trim() === "";
}

/** Words each side alone has; punctuation and whitespace do not count. */
export function countChangedWords(segments: CaptionDiffSegment[]): {
  removed: number;
  added: number;
} {
  let removed = 0;
  let added = 0;
  for (const segment of segments) {
    if (segment.kind === "same") continue;
    const words = segment.text.match(WORD_PATTERN)?.length ?? 0;
    if (segment.kind === "removed") removed += words;
    else added += words;
  }
  return { removed, added };
}

const ELLIPSIS = "…";
/** How far a cut may move to land between words rather than inside one. */
const WORD_BOUNDARY_SLACK = 12;

/** Shortens unchanged runs to `contextChars` around changes; changed text is never cut. */
export function collapseDiffContext(
  segments: CaptionDiffSegment[],
  contextChars: number,
): CaptionDiffSegment[] {
  if (!segments.some((segment) => segment.kind !== "same")) return segments;

  return segments.map((segment, index) => {
    if (segment.kind !== "same") return segment;
    const first = index === 0;
    const last = index === segments.length - 1;
    const { text } = segment;
    if (first) {
      return text.length > contextChars ? { ...segment, text: ELLIPSIS + tail(text) } : segment;
    }
    if (last) {
      return text.length > contextChars ? { ...segment, text: head(text) + ELLIPSIS } : segment;
    }
    // Only worth a gap once it hides more than the ellipsis shows.
    if (text.length <= contextChars * 2 + WORD_BOUNDARY_SLACK) return segment;
    return { ...segment, text: `${head(text)} ${ELLIPSIS} ${tail(text)}` };
  });

  function tail(text: string): string {
    const kept = text.slice(-contextChars);
    const space = kept.search(/\s/);
    return space >= 0 && space < WORD_BOUNDARY_SLACK ? kept.slice(space).trimStart() : kept;
  }

  function head(text: string): string {
    const kept = text.slice(0, contextChars);
    const space = kept.search(/\s\S*$/);
    return space > contextChars - WORD_BOUNDARY_SLACK ? kept.slice(0, space).trimEnd() : kept;
  }
}

/**
 * Hides unchanged lines further than `contextLines` from a change, each run behind one "…" line
 * at the run's outermost indent, so long text of many lines, such as JSON, shows what changed.
 */
export function collapseDiffLines(
  segments: CaptionDiffSegment[],
  contextLines: number,
): CaptionDiffSegment[] {
  if (!segments.some((segment) => segment.kind !== "same")) return segments;

  return segments.flatMap((segment, index) => {
    if (segment.kind !== "same") return [segment];
    const first = index === 0;
    const last = index === segments.length - 1;
    const lines = segment.text.split("\n");
    // A line that holds part of a change stays; only whole lines between changes can go.
    const startsLine = first || segments[index - 1].text.endsWith("\n");
    const from = (startsLine ? 0 : 1) + (first ? 0 : contextLines);
    const to = last ? lines.length : lines.length - 1 - contextLines;
    // Only worth a gap once it hides more than the line it takes.
    if (to - from < 2) return [segment];
    const kept = (text: string): CaptionDiffSegment[] => (text ? [{ kind: "same", text }] : []);
    return [
      ...kept(from > 0 ? `${lines.slice(0, from).join("\n")}\n` : ""),
      { kind: "same", text: outermostIndent(lines.slice(from, to)) + ELLIPSIS, gap: true },
      ...kept(to < lines.length ? `\n${lines.slice(to).join("\n")}` : ""),
    ];
  });
}

function outermostIndent(lines: string[]): string {
  let indent: string | null = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const own = /^[^\S\r\n]*/.exec(line)?.[0] ?? "";
    if (indent === null || own.length < indent.length) indent = own;
  }
  return indent ?? "";
}
