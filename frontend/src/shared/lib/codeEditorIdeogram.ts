import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { ideogramElementRanges } from "@/shared/lib/codeEditorIdeogramMarkers";

type JsonTree = ReturnType<typeof syntaxTree>;
type JsonNode = JsonTree["topNode"];

const HEX_STRING = /^"#[0-9a-fA-F]{6}"$/;

class ColorSwatch extends WidgetType {
  constructor(readonly color: string) {
    super();
  }

  override eq(other: ColorSwatch): boolean {
    return other.color === this.color;
  }

  override toDOM(): HTMLElement {
    const swatch = document.createElement("span");
    swatch.className = "cm-color-swatch";
    // The caption's own colour, as Ideogram reads it.
    swatch.style.setProperty("--swatch-color", this.color);
    swatch.setAttribute("aria-hidden", "true");
    return swatch;
  }
}

function colorSwatches(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const tree = syntaxTree(view.state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(node) {
        if (node.name !== "String") return;
        const text = view.state.sliceDoc(node.from, node.to);
        if (!HEX_STRING.test(text)) return;
        const swatch = new ColorSwatch(text.slice(1, -1));
        builder.add(node.from, node.from, Decoration.widget({ widget: swatch, side: -1 }));
      },
    });
  }
  return builder.finish();
}

/** A small square of each `#RRGGBB` colour in the caption, before its string. */
const ideogramColorSwatches = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = colorSwatches(view);
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = colorSwatches(update.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const TOP_KEYS = ["high_level_description", "style_description", "compositional_deconstruction"];
/** Ideogram's style keys; a photograph takes `photo`, anything else `art_style`. */
const STYLE_KEYS = ["aesthetics", "lighting", "photo", "medium", "art_style", "color_palette"];
const LAYOUT_KEYS = ["background", "elements"];
const ELEMENT_KEYS = ["type", "bbox", "text", "desc", "color_palette"];
const MEDIUMS = ["photograph", "illustration", "3d_render", "painting", "graphic_design"];

const KEYS_BY_PATH: Record<string, readonly string[]> = {
  "": TOP_KEYS,
  style_description: STYLE_KEYS,
  compositional_deconstruction: LAYOUT_KEYS,
  "compositional_deconstruction/elements/[]": ELEMENT_KEYS,
};

const VALUES_BY_KEY: Record<string, { path: string; values: readonly string[] }> = {
  type: { path: "compositional_deconstruction/elements/[]", values: ["obj", "text"] },
  medium: { path: "style_description", values: MEDIUMS },
};

const KEY_DETAILS: Record<string, string> = {
  high_level_description: "required",
  compositional_deconstruction: "required",
  photo: "photographs",
  art_style: "anything else",
  bbox: "[y_min, x_min, y_max, x_max]",
  text: "text elements",
};

function keyName(text: string, property: JsonNode): string | null {
  const name = property.getChild("PropertyName");
  if (!name) return null;
  try {
    const key: unknown = JSON.parse(text.slice(name.from, name.to));
    return typeof key === "string" ? key : null;
  } catch {
    return null;
  }
}

/** The innermost object or list around `pos`, and the keys leading to it. */
function container(tree: JsonTree, text: string, pos: number) {
  let node: JsonNode | null = tree.resolveInner(pos, -1);
  while (node && node.name !== "Object" && node.name !== "Array") node = node.parent;
  if (!node) return null;
  const path: string[] = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "Property") path.unshift(keyName(text, parent) ?? "?");
    else if (parent.name === "Array") path.unshift("[]");
  }
  return { node, path: path.join("/") };
}

/**
 * The keys written directly in the object opening at `open`, read from the text: mid-edit the
 * parse tree can split the object and lose the keys after the cursor.
 */
function objectKeys(text: string, open: number): Set<string> {
  const keys = new Set<string>();
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      // A string ends at its quote, or at the line's end while one is half typed.
      let end = index + 1;
      while (end < text.length && text[end] !== '"' && text[end] !== "\n") {
        end += text[end] === "\\" ? 2 : 1;
      }
      if (depth === 1 && /^\s*:/.test(text.slice(end + 1, end + 40))) {
        keys.add(text.slice(index + 1, end));
      }
      index = end;
    } else if (char === "{" || char === "[") {
      depth++;
    } else if (char === "}" || char === "]") {
      depth--;
      if (depth === 0) break;
    }
  }
  return keys;
}

/** What a completion replaces: from the opening quote, through a closing one already typed. */
export interface IdeogramCompletions {
  from: number;
  to: number;
  typed: string;
  options: { label: string; insert: string; detail?: string }[];
}

const TYPED = /"?[\w]*$/;
const KEY_BEFORE = /"((?:[^"\\]|\\.)*)"\s*$/;

/**
 * Ideogram keys where a key goes and known values for `type` and `medium`, from the JSON
 * around `pos`. Without `explicit` it waits for an opening quote.
 */
export function ideogramCompletions(
  tree: JsonTree,
  text: string,
  pos: number,
  explicit = false,
): IdeogramCompletions | null {
  const typedMatch = TYPED.exec(text.slice(Math.max(0, pos - 80), pos));
  const typed = typedMatch?.[0] ?? "";
  const quoted = typed.startsWith('"');
  if (!quoted && !explicit) return null;
  const from = pos - typed.length;
  const to = pos + (quoted && text[pos] === '"' ? 1 : 0);
  const before = text.slice(0, from).trimEnd();
  const previous = before.at(-1);
  const around = container(tree, text, from);
  if (!around) return null;

  if (previous === ":") {
    const key = KEY_BEFORE.exec(before.slice(0, -1))?.[1];
    const known = key === undefined ? undefined : VALUES_BY_KEY[key];
    if (!known || known.path !== around.path) return null;
    const options = known.values.map((value) => ({ label: value, insert: `"${value}"` }));
    return { from, to, typed: typed.replace(/^"/, ""), options };
  }

  if ((previous !== "{" && previous !== ",") || around.node.name !== "Object") return null;
  const keys = KEYS_BY_PATH[around.path];
  if (!keys) return null;
  const present = objectKeys(text, around.node.from);
  const options = keys
    .filter((key) => !present.has(key))
    .map((key) => {
      const detail = KEY_DETAILS[key];
      return { label: key, insert: `"${key}": `, ...(detail ? { detail } : {}) };
    });
  return options.length > 0 ? { from, to, typed: typed.replace(/^"/, ""), options } : null;
}

function completionSource(context: CompletionContext): CompletionResult | null {
  const { state, pos, explicit } = context;
  const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
  const found = ideogramCompletions(tree, state.doc.toString(), pos, explicit);
  if (!found) return null;
  const closed = found.to > pos;
  const options = found.options.map((option): Completion => ({
    label: option.label,
    ...(option.detail ? { detail: option.detail } : {}),
    type: "property",
    apply: (view, _completion, _from, to) => {
      // The closing quote typed with the opening one is replaced too.
      const end = closed && view.state.sliceDoc(to, to + 1) === '"' ? to + 1 : to;
      view.dispatch({
        changes: { from: found.from, to: end, insert: option.insert },
        selection: { anchor: found.from + option.insert.length },
      });
    },
  }));
  // Matched on what follows the quote, so the list filters as the key is typed.
  return { from: pos - found.typed.length, to: pos, options, validFor: /^\w*$/ };
}

/** Ideogram keys and values as you type a quote, or on Ctrl+Space. */
export const ideogramCompletion: Extension = autocompletion({
  override: [completionSource],
  activateOnTyping: true,
  closeOnBlur: true,
  icons: false,
});

/** Which element the cursor is in, by its place in `elements`; `null` outside one or unfocused. */
export function activeIdeogramElement(
  ranges: readonly { from: number; to: number }[],
  pos: number,
): number | null {
  const index = ranges.findIndex((range) => pos > range.from && pos < range.to);
  return index < 0 ? null : index;
}

/**
 * Tells the latest `onChange` which element the cursor is in while the editor has focus; a
 * ref, so one listener lasts the editor's life.
 */
export function ideogramActiveElement(onChange: {
  readonly current: ((index: number | null) => void) | undefined;
}): Extension {
  let last: number | null = null;
  return EditorView.updateListener.of((update) => {
    if (!update.docChanged && !update.selectionSet && !update.focusChanged) return;
    const { state } = update;
    let next: number | null = null;
    if (update.view.hasFocus) {
      const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
      const ranges = ideogramElementRanges(tree, state.doc.toString());
      next = activeIdeogramElement(ranges, state.selection.main.head);
    }
    if (next === last) return;
    last = next;
    onChange.current?.(next);
  });
}

/** Swatches and completion for an Ideogram caption. */
export const ideogramEditing: Extension = [ideogramColorSwatches, ideogramCompletion];
