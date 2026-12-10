import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type EditorState, type Extension } from "@codemirror/state";
import {
  Decoration,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from "@codemirror/view";
import { ideogramBoxColor, ideogramBoxes } from "@/shared/lib/ideogramCaption";

type JsonTree = ReturnType<typeof syntaxTree>;
type JsonNode = JsonTree["topNode"];

const VALUE_NODES = new Set(["Object", "Array", "String", "Number", "True", "False", "Null"]);

export function values(node: JsonNode): JsonNode[] {
  const found: JsonNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (VALUE_NODES.has(child.name)) found.push(child);
  }
  return found;
}

export function propertyValue(text: string, object: JsonNode, key: string): JsonNode | null {
  for (const property of object.getChildren("Property")) {
    const name = property.getChild("PropertyName");
    if (!name) continue;
    try {
      if (JSON.parse(text.slice(name.from, name.to)) === key) return values(property)[0] ?? null;
    } catch {
      // A key still being typed names nothing.
    }
  }
  return null;
}

/** Where each item of `compositional_deconstruction.elements` is in a parsed JSON text. */
export function ideogramElementRanges(
  tree: JsonTree,
  text: string,
): { from: number; to: number }[] {
  const caption = tree.topNode.getChild("Object");
  const layout = caption && propertyValue(text, caption, "compositional_deconstruction");
  const elements = layout?.name === "Object" ? propertyValue(text, layout, "elements") : null;
  return elements?.name === "Array"
    ? values(elements).map((element) => ({ from: element.from, to: element.to }))
    : [];
}

/** Where each item of `compositional_deconstruction.elements` starts in a parsed JSON text. */
export function ideogramElementStarts(tree: JsonTree, text: string): number[] {
  return ideogramElementRanges(tree, text).map((range) => range.from);
}

class BoxMarker extends WidgetType {
  constructor(readonly index: number) {
    super();
  }

  override eq(other: BoxMarker): boolean {
    return other.index === this.index;
  }

  override toDOM(): HTMLElement {
    const marker = document.createElement("span");
    marker.className = "cm-bbox-marker";
    marker.style.setProperty("--bbox-color", ideogramBoxColor(this.index));
    marker.textContent = String(this.index + 1);
    marker.setAttribute("aria-hidden", "true");
    return marker;
  }
}

function parses(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * The boxes the image overlay draws, so a marker shows exactly when its box does; `null` while
 * the JSON does not parse, as when a key is half typed.
 */
function boxMarkers(state: EditorState): DecorationSet | null {
  const text = state.doc.toString();
  if (!parses(text)) return null;
  const boxed = new Set(ideogramBoxes(text).map((box) => box.index));
  if (boxed.size === 0) return Decoration.none;

  const tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state);
  const builder = new RangeSetBuilder<Decoration>();
  ideogramElementStarts(tree, text).forEach((from, index) => {
    if (!boxed.has(index)) return;
    builder.add(from, from, Decoration.widget({ widget: new BoxMarker(index), side: -1 }));
  });
  return builder.finish();
}

/** Numbers each boxed Ideogram element in its box's colour, matching the image overlay. */
export const ideogramBoxMarkers: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = boxMarkers(view.state) ?? Decoration.none;
    }

    update(update: ViewUpdate) {
      // The parse can finish after the edit that started it.
      if (update.docChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        // Mid-edit the markers stay where they were, moved along with the text.
        this.decorations = boxMarkers(update.state) ?? this.decorations.map(update.changes);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);
