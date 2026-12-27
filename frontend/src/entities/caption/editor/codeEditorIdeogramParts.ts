import { EditorState, StateField } from "@codemirror/state";
import { json } from "@codemirror/lang-json";
import { syntaxTree } from "@codemirror/language";
import {
  completeTree,
  findProperty,
  propertyValue,
  readValue,
  values,
  type JsonNode,
  type JsonTree,
} from "@/entities/caption/editor/codeEditorJsonTree";
import {
  boxBounds,
  ELEMENT_TYPES,
  HEX_COLOR,
  ideogramIssues,
  INSTRUCTION_KEY,
  INSTRUCTION_LIST_KEYS,
  INSTRUCTION_LISTS,
  LAYOUT_KEY,
  MAX_ELEMENT_PALETTE,
  MAX_IMAGE_PALETTE,
  MEDIUMS,
  STYLE_KEY,
  type IdeogramBoxBounds,
} from "@/entities/caption/ideogramCaption";

// Where the parts of an Ideogram caption that a widget stands for are in its text.

export interface TextRange {
  from: number;
  to: number;
}

export interface BoxPart extends TextRange {
  /** Where the whole `"bbox": [...]` starts. */
  property: number;
  numbers: TextRange[];
  bounds: IdeogramBoxBounds | null;
}

export interface ElementPart extends TextRange {
  /** The element's place in `elements`, which numbers its box on the picture. */
  index: number;
  /** Its description, or the text it draws. */
  name: string;
  /** The end of its `"type": "..."`, after which a box can be added. */
  typeEnd: number | null;
  typeStart: number | null;
  box: BoxPart | null;
}

export interface ColorPart extends TextRange {
  value: string;
}

export interface PalettePart extends TextRange {
  count: number;
  max: number;
}

export interface ChoicePart extends TextRange {
  key: string;
  value: string;
  options: readonly string[];
}

export interface IdeogramParts {
  elements: ElementPart[];
  colors: ColorPart[];
  /** Finished palettes only: one still being typed has no place to add to. */
  palettes: PalettePart[];
  choices: ChoicePart[];
  /** The `elements` list, once its bracket is closed. */
  list: TextRange | null;
}

function boxPart(text: string, element: JsonNode): BoxPart | null {
  const property = findProperty(text, element, "bbox");
  const value = property && values(property)[0];
  if (!property || !value) return null;
  return {
    property: property.from,
    from: value.from,
    to: value.to,
    numbers:
      value.name === "Array"
        ? values(value)
            .filter((node) => node.name === "Number")
            .map(({ from, to }) => ({ from, to }))
        : [],
    bounds: boxBounds(readValue(text, value)),
  };
}

/** The tree keeps its shape while the JSON is half typed, so the parts stay put as you write. */
export function ideogramParts(tree: JsonTree, text: string): IdeogramParts {
  const parts: IdeogramParts = { elements: [], colors: [], palettes: [], choices: [], list: null };
  const root = tree.topNode.getChild("Object");
  if (!root) return parts;

  const object = (owner: JsonNode, key: string) => {
    const value = propertyValue(text, owner, key);
    return value?.name === "Object" ? value : null;
  };
  const addPalette = (owner: JsonNode, max: number) => {
    const palette = propertyValue(text, owner, "color_palette");
    if (palette?.name !== "Array") return;
    const items = values(palette);
    for (const item of items) {
      const value = readValue(text, item);
      if (typeof value === "string" && HEX_COLOR.test(value)) {
        parts.colors.push({ from: item.from, to: item.to, value: value.toUpperCase() });
      }
    }
    if (text[palette.to - 1] === "]") {
      parts.palettes.push({ from: palette.from, to: palette.to, count: items.length, max });
    }
  };
  const addChoice = (owner: JsonNode, key: string, options: readonly string[]) => {
    const node = propertyValue(text, owner, key);
    const value = node?.name === "String" ? readValue(text, node) : undefined;
    if (!node || typeof value !== "string") return;
    parts.choices.push({ from: node.from, to: node.to, key, value, options });
  };

  const style = object(root, STYLE_KEY);
  if (style) {
    addPalette(style, MAX_IMAGE_PALETTE);
    addChoice(style, "medium", MEDIUMS);
  }

  const layout = object(root, LAYOUT_KEY);
  const list = layout && propertyValue(text, layout, "elements");
  if (list?.name === "Array") {
    if (text[list.to - 1] === "]") parts.list = { from: list.from, to: list.to };
    values(list).forEach((element, index) => {
      const isObject = element.name === "Object";
      const type = isObject ? findProperty(text, element, "type") : null;
      const named = ["desc", "text"]
        .map((key) => (isObject ? propertyValue(text, element, key) : null))
        .map((node) => (node ? readValue(text, node) : ""))
        .find((value): value is string => typeof value === "string" && value.trim() !== "");
      parts.elements.push({
        index,
        from: element.from,
        to: element.to,
        name: named?.trim() ?? "",
        typeStart: type?.from ?? null,
        typeEnd: type?.to ?? null,
        box: isObject ? boxPart(text, element) : null,
      });
      if (!isObject) return;
      addPalette(element, MAX_ELEMENT_PALETTE);
      addChoice(element, "type", ELEMENT_TYPES);
    });
  }

  const instruction = object(root, INSTRUCTION_KEY);
  if (instruction) {
    for (const key of INSTRUCTION_LIST_KEYS) {
      const entries = propertyValue(text, instruction, key);
      if (entries?.name !== "Array") continue;
      for (const entry of values(entries)) {
        if (entry.name === "Object") addChoice(entry, "type", INSTRUCTION_LISTS[key].types);
      }
    }
  }
  return parts;
}

/** The parts of the document as it stands, for everything that draws or edits them. */
export const ideogramPartsField = StateField.define<IdeogramParts>({
  create: (state) => ideogramParts(completeTree(state), state.doc.toString()),
  update(parts, transaction) {
    // The parse can finish after the edit that started it.
    const parsed = syntaxTree(transaction.startState) !== syntaxTree(transaction.state);
    if (!transaction.docChanged && !parsed) return parts;
    return ideogramParts(completeTree(transaction.state), transaction.state.doc.toString());
  },
});

/** The same parts for a text outside an editor. */
export function ideogramPartsOf(text: string): IdeogramParts {
  const state = EditorState.create({ doc: text, extensions: [json()] });
  return ideogramParts(completeTree(state), text);
}

/** Where to put the cursor for what `jsonCaptionNote` says about the text. */
export function captionNotePosition(text: string): number {
  try {
    JSON.parse(text);
  } catch (error) {
    const position = /\bat position (\d+)/.exec(error instanceof Error ? error.message : "");
    return position ? Number(position[1]) : text.length;
  }
  const issue = ideogramIssues(text)[0] ?? "";
  const element = /^Element (\d+)/.exec(issue);
  if (element) {
    const part = ideogramPartsOf(text).elements[Number(element[1]) - 1];
    if (part) {
      if (/bbox/.test(issue) && part.box) return part.box.from + 1;
      if (/ type /.test(issue) && part.typeEnd !== null) return part.typeEnd;
      // Something is missing: the end of the element is where it would go.
      return part.to - (/\s*\}$/.exec(text.slice(0, part.to))?.[0].length ?? 0);
    }
  }
  const key = /^Style/.test(issue)
    ? "color_palette"
    : /\b([a-z]+(?:_[a-z]+)+|elements)\b/.exec(issue)?.[1];
  const found = key ? text.indexOf(`"${key}"`) : -1;
  return found < 0 ? 1 : found + (key?.length ?? 0) + 2;
}
