import { type Extension, RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  ViewPlugin,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from "@codemirror/view";
import { findLiteralMatchRanges, findSearchMatchRanges } from "@/shared/lib/searchMatchRanges";

const matchMark = Decoration.mark({ class: "cm-query-match" });
const issuePhraseMark = Decoration.mark({ class: "cm-query-match cm-issue-phrase" });
const tokenMark = Decoration.mark({ class: "cm-placeholder-token" });

type FindRanges = (text: string) => { from: number; to: number }[];

function buildMatchDecorations(
  view: EditorView,
  findRanges: FindRanges,
  mark: Decoration,
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const text = view.state.doc.toString();
  for (const range of findRanges(text)) {
    builder.add(range.from, range.to, mark);
  }
  return builder.finish();
}

/** Marks every range `findRanges` reports; callers rebuild it when their inputs change. */
function matchHighlight(findRanges: FindRanges, mark = matchMark): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = buildMatchDecorations(view, findRanges, mark);
      }

      update(update: ViewUpdate) {
        if (update.docChanged) {
          this.decorations = buildMatchDecorations(update.view, findRanges, mark);
        }
      }
    },
    {
      decorations: (value) => value.decorations,
    },
  );
}

export function queryMatchHighlight(query: string, useRegex: boolean): Extension {
  const trimmed = query.trim();
  if (!trimmed) return [];

  return matchHighlight((text) => findSearchMatchRanges(text, trimmed, useRegex));
}

/** Highlights fixed phrases (issue snippets) rather than a search query. */
export function literalMatchHighlight(terms: readonly string[]): Extension {
  const cleaned = terms.map((term) => term.trim()).filter(Boolean);
  if (cleaned.length === 0) return [];

  return matchHighlight((text) => findLiteralMatchRanges(text, cleaned), issuePhraseMark);
}

/** Where each token occurs, exactly as written; tokens are assumed not to overlap each other. */
function findTokenRanges(text: string, tokens: readonly string[]): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  for (const token of tokens) {
    for (let at = text.indexOf(token); at !== -1; at = text.indexOf(token, at + token.length)) {
      found.push({ from: at, to: at + token.length });
    }
  }
  return found.sort((left, right) => left.from - right.from);
}

/** Marks placeholders a job fills in, such as `{caption}`, apart from the text around them. */
export function placeholderTokenHighlight(tokens: readonly string[]): Extension {
  const cleaned = tokens.filter(Boolean);
  if (cleaned.length === 0) return [];

  return matchHighlight((text) => findTokenRanges(text, cleaned), tokenMark);
}
