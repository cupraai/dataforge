import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import {
  completeTree,
  propertyName,
  type JsonNode,
  type JsonTree,
} from "@/entities/caption/editor/codeEditorJsonTree";
import {
  CAPTION_KEYS,
  DESCRIPTION_KEY,
  ELEMENT_KEYS,
  ELEMENT_TYPES,
  INSTRUCTION_KEY,
  INSTRUCTION_KEYS,
  INSTRUCTION_LIST_KEYS,
  INSTRUCTION_LISTS,
  LAYOUT_KEY,
  LAYOUT_KEYS,
  MEDIUMS,
  STYLE_KEY,
  STYLE_KEYS,
} from "@/entities/caption/ideogramCaption";

/** Paths as {@link container} spells them: the keys leading to an object, `[]` for a list item. */
const ELEMENT_PATH = `${LAYOUT_KEY}/elements/[]`;
const entryPath = (list: string) => `${INSTRUCTION_KEY}/${list}/[]`;

/** Keys by the path of the object they go in; the root's are {@link rootKeys}. */
const KEYS_BY_PATH: Record<string, readonly string[]> = {
  [STYLE_KEY]: STYLE_KEYS,
  [LAYOUT_KEY]: LAYOUT_KEYS,
  [ELEMENT_PATH]: ELEMENT_KEYS,
  [INSTRUCTION_KEY]: INSTRUCTION_KEYS,
  ...Object.fromEntries(INSTRUCTION_LIST_KEYS.map((list) => [entryPath(list), ["type", "desc"]])),
};

/** An empty root also offers the edit instruction, which stands alone. */
function rootKeys(present: Set<string>): readonly string[] {
  if (present.has(INSTRUCTION_KEY)) return [];
  return CAPTION_KEYS.some((key) => present.has(key))
    ? CAPTION_KEYS
    : [...CAPTION_KEYS, INSTRUCTION_KEY];
}

const VALUES_BY_KEY: Record<string, { path: string; values: readonly string[] }[]> = {
  type: [
    { path: ELEMENT_PATH, values: ELEMENT_TYPES },
    ...INSTRUCTION_LIST_KEYS.map((list) => ({
      path: entryPath(list),
      values: INSTRUCTION_LISTS[list].types,
    })),
  ],
  medium: [{ path: STYLE_KEY, values: MEDIUMS }],
};

const KEY_DETAILS: Record<string, string> = {
  [DESCRIPTION_KEY]: "required",
  [LAYOUT_KEY]: "required",
  [INSTRUCTION_KEY]: "edit with reference images",
  ...Object.fromEntries(INSTRUCTION_KEYS.map((key) => [key, "required"])),
  photo: "photographs",
  art_style: "anything else",
  bbox: "[y_min, x_min, y_max, x_max]",
  text: "text elements",
};

/** The innermost object or list around `pos`, and the keys leading to it. */
function container(tree: JsonTree, text: string, pos: number) {
  let node: JsonNode | null = tree.resolveInner(pos, -1);
  while (node && node.name !== "Object" && node.name !== "Array") node = node.parent;
  if (!node) return null;
  const path: string[] = [];
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === "Property") path.unshift(propertyName(text, parent) ?? "?");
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

// Instruction types hold a colon, as in "object_reference:object_move".
const TYPED = /"?[\w:]*$/;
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
    const known =
      key === undefined
        ? undefined
        : VALUES_BY_KEY[key]?.find((entry) => entry.path === around.path);
    if (!known) return null;
    const options = known.values.map((value) => ({ label: value, insert: `"${value}"` }));
    return { from, to, typed: typed.replace(/^"/, ""), options };
  }

  if ((previous !== "{" && previous !== ",") || around.node.name !== "Object") return null;
  const present = objectKeys(text, around.node.from);
  const keys = around.path === "" ? rootKeys(present) : KEYS_BY_PATH[around.path];
  if (!keys) return null;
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
  const found = ideogramCompletions(completeTree(state), state.doc.toString(), pos, explicit);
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
  return { from: pos - found.typed.length, to: pos, options, validFor: /^[\w:]*$/ };
}

/** Ideogram keys and values as you type a quote, or on Ctrl+Space. */
export const ideogramCompletion: Extension = autocompletion({
  override: [completionSource],
  activateOnTyping: true,
  closeOnBlur: true,
  icons: false,
});
