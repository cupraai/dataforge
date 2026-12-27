import { history } from "@codemirror/commands";
import { Annotation, type ChangeSpec, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { ideogramPartsField } from "@/entities/caption/editor/codeEditorIdeogramParts";
import { gridCoords, type IdeogramBoxBounds } from "@/entities/caption/ideogramCaption";

// What the widgets of a JSON caption change. Each is one ordinary edit, so Ctrl+Z covers it.

/** Where a new box or element starts: the middle of the picture. */
export const NEW_BOX: IdeogramBoxBounds = { top: 350, left: 350, bottom: 650, right: 650 };

const widgetEdit = Annotation.define<true>();

/** Changes that follow each other quickly are one step, so a whole drag undoes at once. */
export const widgetHistory: Extension = history({
  joinToEvent: (transaction, adjacent) => adjacent || transaction.annotation(widgetEdit) === true,
});

function change(view: EditorView, changes: ChangeSpec, cursor?: number): void {
  view.dispatch({
    changes,
    annotations: widgetEdit.of(true),
    ...(cursor === undefined ? {} : { selection: { anchor: cursor }, scrollIntoView: true }),
  });
}

/** Removes a list item or a property together with the comma that belonged to it. */
function cut(view: EditorView, from: number, to: number): void {
  const text = view.state.doc.toString();
  const comma = /,\s*$/.exec(text.slice(0, from));
  if (comma) {
    change(view, { from: from - comma[0].length, to });
    return;
  }
  const next = /^\s*,\s*/.exec(text.slice(to));
  change(view, { from, to: to + (next?.[0].length ?? 0) });
}

function indentOf(view: EditorView, position: number): string {
  return /^\s*/.exec(view.state.doc.lineAt(position).text)?.[0] ?? "";
}

/** Writes an element's box, adding one after its `type` when it has none. */
export function setBox(view: EditorView, index: number, bounds: IdeogramBoxBounds): void {
  const element = view.state.field(ideogramPartsField).elements[index];
  if (!element) return;
  const text = `[${gridCoords(bounds).join(", ")}]`;
  if (element.box) {
    change(view, { from: element.box.from, to: element.box.to, insert: text });
    return;
  }
  if (element.typeStart === null || element.typeEnd === null) return;
  const line = view.state.doc.lineAt(element.typeStart);
  const indent = indentOf(view, element.typeStart);
  const ownLine = line.from + indent.length === element.typeStart;
  const gap = ownLine ? `\n${indent}` : " ";
  change(view, { from: element.typeEnd, insert: `,${gap}"bbox": ${text}` });
}

export function removeBox(view: EditorView, index: number): void {
  const box = view.state.field(ideogramPartsField).elements[index]?.box;
  if (box) cut(view, box.property, box.to);
}

export function setColor(view: EditorView, index: number, color: string): void {
  const part = view.state.field(ideogramPartsField).colors[index];
  if (part) change(view, { from: part.from, to: part.to, insert: `"${color}"` });
}

export function removeColor(view: EditorView, index: number): void {
  const part = view.state.field(ideogramPartsField).colors[index];
  if (part) cut(view, part.from, part.to);
}

/** Appends a color to a palette and returns its place among all colors, or -1. */
export function addColor(view: EditorView, palette: number, color: string): number {
  const part = view.state.field(ideogramPartsField).palettes[palette];
  if (!part) return -1;
  const inner = view.state.sliceDoc(part.from + 1, part.to - 1).trimEnd();
  const at = part.from + 1 + inner.length;
  change(view, { from: at, insert: `${part.count > 0 ? ", " : ""}"${color}"` });
  return view.state.field(ideogramPartsField).colors.findIndex((added) => added.from >= at);
}

export function setChoice(view: EditorView, index: number, value: string): void {
  const part = view.state.field(ideogramPartsField).choices[index];
  if (part) change(view, { from: part.from, to: part.to, insert: JSON.stringify(value) });
}

/** Adds an element with a box in the middle and puts the cursor in its description. */
export function addElement(view: EditorView): void {
  const { elements, list } = view.state.field(ideogramPartsField);
  if (!list) return;
  const last = elements.at(-1);
  const outer = indentOf(view, last ? last.from : list.from);
  const indent = last ? outer : `${outer}  `;
  const start =
    `${last ? "," : ""}\n${indent}{\n${indent}  "type": "obj",\n` +
    `${indent}  "bbox": [${gridCoords(NEW_BOX).join(", ")}],\n${indent}  "desc": "`;
  const end = `"\n${indent}}${last ? "" : `\n${outer}`}`;
  const from = last ? last.to : list.from + 1;
  change(view, { from, to: last ? from : list.to - 1, insert: start + end }, from + start.length);
  view.focus();
}
