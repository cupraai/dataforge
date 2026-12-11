import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type EditorState, type Extension } from "@codemirror/state";
import {
  Decoration,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from "@codemirror/view";
import {
  completeTree,
  propertyValue,
  values,
  type JsonTree,
} from "@/shared/lib/codeEditorJsonTree";
import { ideogramBoxColor, ideogramBoxes, LAYOUT_KEY } from "@/shared/lib/ideogramCaption";

/** Where each item of `compositional_deconstruction.elements` is in a parsed JSON text. */
export function ideogramElementRanges(
  tree: JsonTree,
  text: string,
): { from: number; to: number }[] {
  const caption = tree.topNode.getChild("Object");
  const layout = caption && propertyValue(text, caption, LAYOUT_KEY);
  const elements = layout?.name === "Object" ? propertyValue(text, layout, "elements") : null;
  return elements?.name === "Array"
    ? values(elements).map((element) => ({ from: element.from, to: element.to }))
    : [];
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

/**
 * The boxes the image overlay draws, so a marker shows exactly when its box does; `null` while
 * the JSON does not parse, as when a key is half typed.
 */
function boxMarkers(state: EditorState): DecorationSet | null {
  const text = state.doc.toString();
  const boxes = ideogramBoxes(text);
  if (boxes === null) return null;
  const boxed = new Set(boxes.map((box) => box.index));
  if (boxed.size === 0) return Decoration.none;

  const builder = new RangeSetBuilder<Decoration>();
  ideogramElementRanges(completeTree(state), text).forEach(({ from }, index) => {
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
