import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type SelectionRange,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

type SyntaxNode = ReturnType<typeof syntaxTree>["topNode"];

type InlineFormat = "bold" | "italic" | "strikethrough" | "code";
type LineFormat = "heading1" | "heading2" | "heading3" | "quote" | "bullets" | "numbers";
export type MarkdownFormat = InlineFormat | LineFormat | "link";

/** How each is written, and what the parser calls it and its marks. */
const INLINE: Record<InlineFormat, { mark: string; node: string; markNode: string }> = {
  bold: { mark: "**", node: "StrongEmphasis", markNode: "EmphasisMark" },
  italic: { mark: "*", node: "Emphasis", markNode: "EmphasisMark" },
  strikethrough: { mark: "~~", node: "Strikethrough", markNode: "StrikethroughMark" },
  code: { mark: "`", node: "InlineCode", markNode: "CodeMark" },
};
const INLINE_FORMATS = Object.keys(INLINE) as InlineFormat[];

const LINE_MARKS: Record<Exclude<LineFormat, "quote">, (index: number) => string> = {
  heading1: () => "# ",
  heading2: () => "## ",
  heading3: () => "### ",
  bullets: () => "- ",
  numbers: (index) => `${index + 1}. `,
};

const LINK_TARGET = "https://";
/** Quote marks, the indent, and the one heading or list mark a line can start with. */
const LINE_START = /^((?:>[ \t]?)*)([ \t]*)((?:#{1,6}|[-*+]|\d+[.)])[ \t]+)?/;

function treeOf(state: EditorState, upTo: number) {
  // Long texts are parsed piece by piece; a click can wait the moment the rest takes.
  return ensureSyntaxTree(state, upTo, 100) ?? syntaxTree(state);
}

/** The innermost node of that name around the whole range. */
function nodeAround(state: EditorState, from: number, to: number, name: string): SyntaxNode | null {
  const tree = treeOf(state, to);
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(from, side); node; node = node.parent) {
      if (node.name === name && node.from <= from && node.to >= to) return node;
    }
  }
  return null;
}

function marksOf(node: SyntaxNode, markNode: string): ChangeSpec[] {
  return node.getChildren(markNode).map(({ from, to }) => ({ from, to }));
}

/** Leaves a link's text: its `[` goes, and everything from its `]` on. */
function linkMarkup(link: SyntaxNode): ChangeSpec[] {
  const [open, close] = link.getChildren("LinkMark");
  return open && close
    ? [
        { from: open.from, to: open.to },
        { from: close.from, to: link.to },
      ]
    : [];
}

function nodesIn(
  state: EditorState,
  range: { from: number; to: number },
  names: readonly string[],
): SyntaxNode[] {
  const found: SyntaxNode[] = [];
  treeOf(state, range.to).iterate({
    from: range.from,
    to: range.to,
    enter: ({ name, node }) => {
      if (names.includes(name)) found.push(node);
    },
  });
  return found;
}

interface LineStart {
  from: number;
  /** Where the quote marks end, and with them the indent. */
  quoteEnd: number;
  markFrom: number;
  markTo: number;
  mark: string;
  blank: boolean;
}

function lineStart(text: string, from: number): LineStart {
  const [all, quote, indent, mark = ""] = LINE_START.exec(text)!;
  const markFrom = from + quote.length + indent.length;
  return {
    from,
    quoteEnd: from + quote.length,
    markFrom,
    markTo: markFrom + mark.length,
    mark: mark.trim(),
    blank: text.length === all.length && !mark,
  };
}

type Span = Pick<SelectionRange, "from" | "to">;

/**
 * What an inline format goes around: the word at the cursor, or the selected text of each line
 * after its heading or list mark and without the spaces at its ends, where Markdown sees no format.
 */
function spansIn(state: EditorState, range: SelectionRange): Span[] {
  const textStart = (position: number) => {
    const line = state.doc.lineAt(position);
    return Math.max(position, lineStart(line.text, line.from).markTo);
  };
  if (range.empty) {
    const cursor = textStart(range.from);
    return [state.wordAt(cursor) ?? { from: cursor, to: cursor }];
  }
  const spans: Span[] = [];
  for (let position = range.from; position <= range.to;) {
    const end = Math.min(range.to, state.doc.lineAt(position).to);
    const from = Math.min(textStart(position), end);
    const text = state.sliceDoc(from, end);
    if (text.trim()) {
      spans.push({
        from: end - text.trimStart().length,
        to: from + text.trimEnd().length,
      });
    }
    position = end + 1;
  }
  return spans;
}

function toggleInline(view: EditorView, format: InlineFormat) {
  const { state } = view;
  const { mark, node, markNode } = INLINE[format];
  view.dispatch(
    state.changeByRange((range) => {
      const spans = spansIn(state, range);
      const formatted = spans.map(({ from, to }) => nodeAround(state, from, to, node));
      if (formatted.every((entry) => entry !== null)) {
        const changes = state.changes(formatted.flatMap((entry) => marksOf(entry, markNode)));
        return { changes, range: range.map(changes) };
      }
      const plain = spans.filter((_, index) => formatted[index] === null);
      const changes = state.changes(
        plain.flatMap(({ from, to }) => [
          { from, insert: mark },
          { from: to, insert: mark },
        ]),
      );
      return {
        changes,
        range: range.empty
          ? EditorSelection.cursor(Math.max(range.from, spans[0].from) + mark.length)
          : range.map(changes),
      };
    }),
  );
}

/** The lines the selection touches; blank ones only when there is nothing else. */
function selectedLines(state: EditorState): LineStart[] {
  const starts = new Map<number, LineStart>();
  for (const range of state.selection.ranges) {
    // A selection that ends at the start of a line has nothing of that line.
    const past = !range.empty && state.doc.lineAt(range.to).from === range.to;
    const end = past ? range.to - 1 : range.to;
    for (let position = range.from; position <= end;) {
      const line = state.doc.lineAt(position);
      starts.set(line.from, lineStart(line.text, line.from));
      position = line.to + 1;
    }
  }
  const lines = [...starts.values()].sort((a, b) => a.from - b.from);
  const written = lines.filter((line) => !line.blank);
  return written.length > 0 ? written : lines;
}

function lineHas(line: LineStart, format: LineFormat): boolean {
  switch (format) {
    case "quote":
      return line.quoteEnd > line.from;
    case "bullets":
      return /^[-*+]$/.test(line.mark);
    case "numbers":
      return /^\d/.test(line.mark);
    default:
      return line.mark === LINE_MARKS[format](0).trim();
  }
}

function toggleLines(view: EditorView, format: LineFormat) {
  const { state } = view;
  const lines = selectedLines(state);
  const remove = lines.every((line) => lineHas(line, format));
  const changes = state.changes(
    lines.map((line, index) => {
      if (format === "quote") {
        return remove
          ? { from: line.from, to: line.quoteEnd }
          : { from: line.from, insert: lineHas(line, format) ? "" : "> " };
      }
      const insert = remove ? "" : LINE_MARKS[format](index);
      return { from: line.markFrom, to: line.markTo, insert };
    }),
  );
  view.dispatch({ changes, selection: state.selection.map(changes, 1) });
}

/** Turns the links the selection touches back into text, or links it. */
function toggleLink(view: EditorView) {
  const { state } = view;
  const links = state.selection.ranges.flatMap((range) => nodesIn(state, range, ["Link"]));
  if (links.length > 0) {
    view.dispatch({ changes: links.flatMap(linkMarkup) });
    return;
  }
  view.dispatch(
    state.changeByRange((range) => {
      const spans = spansIn(state, range);
      const { from } = spans[0] ?? range;
      const { to } = spans.at(-1) ?? range;
      const label = state.sliceDoc(from, to) || "text";
      const target = from + label.length + 3;
      return {
        changes: { from, to, insert: `[${label}](${LINK_TARGET})` },
        // The address is what is left to type or paste.
        range: EditorSelection.range(target, target + LINK_TARGET.length),
      };
    }),
  );
}

export function toggleMarkdown(view: EditorView, format: MarkdownFormat) {
  if (format === "link") toggleLink(view);
  else if (format in INLINE) toggleInline(view, format as InlineFormat);
  else toggleLines(view, format as LineFormat);
  view.focus();
}

/** Takes every mark out of the selection, or out of the whole line without one. */
export function clearMarkdown(view: EditorView) {
  const { state } = view;
  const names = [...INLINE_FORMATS.map((format) => INLINE[format].node), "Link", "Image"];
  const inline = state.selection.ranges.flatMap((range) =>
    nodesIn(state, range.empty ? state.doc.lineAt(range.from) : range, names).flatMap((node) => {
      const format = INLINE_FORMATS.find((entry) => INLINE[entry].node === node.name);
      return format ? marksOf(node, INLINE[format].markNode) : linkMarkup(node);
    }),
  );
  const lines = selectedLines(state).map(({ from, markTo }) => ({ from, to: markTo }));
  view.dispatch({ changes: [...lines, ...inline] });
  view.focus();
}

/** What the text at the cursor, or the whole selection, already is. */
export function markdownFormatsAt(state: EditorState): ReadonlySet<MarkdownFormat> {
  const { main } = state.selection;
  // The same lines, spans and links a button acts on, so it is lit exactly when it would take the
  // format off.
  const lines = selectedLines(state);
  const spans = spansIn(state, main);
  const lineFormats = [...(Object.keys(LINE_MARKS) as LineFormat[]), "quote" as const];
  return new Set<MarkdownFormat>([
    ...lineFormats.filter((format) => lines.every((line) => lineHas(line, format))),
    ...INLINE_FORMATS.filter(
      (format) =>
        spans.length > 0 &&
        spans.every(({ from, to }) => nodeAround(state, from, to, INLINE[format].node) !== null),
    ),
    ...(nodesIn(state, main, ["Link"]).length > 0 ? (["link"] as const) : []),
  ]);
}
