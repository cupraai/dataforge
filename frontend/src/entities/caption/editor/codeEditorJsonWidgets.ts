import { codeFolding, syntaxTree } from "@codemirror/language";
import {
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { ideogramPartsField } from "@/entities/caption/editor/codeEditorIdeogramParts";
import { setBox, widgetHistory } from "@/entities/caption/editor/codeEditorJsonEdits";
import { values } from "@/entities/caption/editor/codeEditorJsonTree";
import { ideogramBoxColor, type IdeogramBoxBounds } from "@/entities/caption/ideogramCaption";

// Widgets that stand in the text of an Ideogram caption, each beside the value it changes.

export type CaptionWidgetKind =
  | "number"
  | "box"
  | "add-box"
  | "color"
  | "add-color"
  | "choice"
  | "add-element";

export interface CaptionWidgetHandlers {
  /** `index` is the widget's place among its kind: an element, color, palette or choice. */
  onUse: (kind: CaptionWidgetKind, index: number, widget: HTMLElement) => void;
  /** The element whose number or box the pointer is on. */
  onHot: (index: number | null) => void;
}

interface WidgetOptions {
  /** Width over height of the picture the boxes belong to. */
  aspect: number;
  /** Without them the widgets only show what the text holds. */
  handlers: { readonly current: CaptionWidgetHandlers } | null;
  /** False omits code-folding placeholders when the host disables folding. */
  folding?: boolean;
  /** False omits CodeMirror's own history when the host owns undo/redo. */
  history?: boolean;
}

const MINI_HEIGHT = 13;

/** Where a box is, as a picture small enough for a line of text. */
function miniBox(bounds: IdeogramBoxBounds | null, aspect: number): string {
  const width = Math.round(Math.min(28, Math.max(8, MINI_HEIGHT * aspect)));
  const x = (value: number) => 1 + (value / 1000) * width;
  const y = (value: number) => 1 + (value / 1000) * MINI_HEIGHT;
  const box = bounds
    ? `<rect class="cm-widget__box" x="${x(bounds.left)}" y="${y(bounds.top)}" ` +
      `width="${Math.max(2, x(bounds.right) - x(bounds.left))}" ` +
      `height="${Math.max(2, y(bounds.bottom) - y(bounds.top))}"/>`
    : "";
  return (
    `<svg width="${width + 2}" height="${MINI_HEIGHT + 2}" aria-hidden="true">` +
    `<rect class="cm-widget__frame" x=".5" y=".5" width="${width + 1}" ` +
    `height="${MINI_HEIGHT + 1}" rx="1.5"/>${box}</svg>`
  );
}

const CHEVRON =
  '<svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5"/></svg>';

const ADD_TEXT: Partial<Record<CaptionWidgetKind, string>> = {
  "add-box": "+ Box",
  "add-color": "+",
  "add-element": "+ Element",
};

function widgetLabel(kind: CaptionWidgetKind, index: number, data: string): string {
  switch (kind) {
    case "number":
      return `Element ${index + 1}`;
    case "box":
      return `Box of element ${index + 1}`;
    case "add-box":
      return "Draw a box for this element";
    case "color":
      return `Color ${data}`;
    case "add-color":
      return "Add a color";
    case "choice":
      return "Choose a value";
    case "add-element":
      return "Add an element";
  }
}

/** Which widget an element of the page draws now: one is reused while its data changes. */
const drawn = new WeakMap<HTMLElement, CaptionWidget>();

class CaptionWidget extends WidgetType {
  constructor(
    readonly kind: CaptionWidgetKind,
    readonly index: number,
    /** What the widget shows, as one comparable value. */
    readonly data: string,
    readonly options: WidgetOptions,
    readonly bounds: IdeogramBoxBounds | null = null,
  ) {
    super();
  }

  override eq(other: CaptionWidget): boolean {
    return (
      other.kind === this.kind &&
      other.index === this.index &&
      other.data === this.data &&
      other.options.aspect === this.options.aspect
    );
  }

  override toDOM(): HTMLElement {
    const { handlers } = this.options;
    if (!handlers) {
      const shown = document.createElement("span");
      this.draw(shown);
      return shown;
    }
    const button = document.createElement("button");
    button.type = "button";
    // The keyboard reaches a widget through its value: Ctrl+Space opens what the cursor is on.
    button.tabIndex = -1;
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      const now = drawn.get(button);
      if (now) handlers.current.onUse(now.kind, now.index, button);
    });
    if (this.kind === "number" || this.kind === "box") {
      button.addEventListener("pointerenter", () =>
        handlers.current.onHot(drawn.get(button)?.index ?? null),
      );
      button.addEventListener("pointerleave", () => handlers.current.onHot(null));
    }
    this.draw(button);
    return button;
  }

  override updateDOM(dom: HTMLElement): boolean {
    const before = drawn.get(dom);
    if (before?.kind !== this.kind || !before.options.handlers !== !this.options.handlers) {
      return false;
    }
    this.draw(dom);
    return true;
  }

  override ignoreEvent(): boolean {
    return true;
  }

  private draw(dom: HTMLElement): void {
    const { kind, index, data } = this;
    const bare = kind === "number" && !data;
    dom.className = `cm-widget cm-widget--${kind}${bare ? " cm-widget--bare" : ""}`;
    if (kind === "number" || kind === "box") {
      dom.style.setProperty("--widget-color", ideogramBoxColor(index));
    }
    // The caption's own colour, as Ideogram reads it.
    if (kind === "color") dom.style.setProperty("--widget-color", data);
    if (kind === "number") dom.textContent = String(index + 1);
    else if (kind === "box") dom.innerHTML = miniBox(this.bounds, this.options.aspect);
    else if (kind === "choice") dom.innerHTML = CHEVRON;
    else dom.textContent = ADD_TEXT[kind] ?? "";
    if (this.options.handlers) {
      const label = widgetLabel(kind, index, data);
      dom.setAttribute("aria-label", label);
      dom.dataset.tip = label;
    } else {
      dom.setAttribute("aria-hidden", "true");
    }
    drawn.set(dom, this);
  }
}

/** `active` is the element being edited, `hot` the one pointed at in the picture or the text. */
export interface LiveElements {
  active: number | null;
  hot: number | null;
}

export const setLiveElements = StateEffect.define<LiveElements>();

const liveField = StateField.define<LiveElements>({
  create: () => ({ active: null, hot: null }),
  update: (live, transaction) =>
    transaction.effects.reduce(
      (current, effect) => (effect.is(setLiveElements) ? effect.value : current),
      live,
    ),
});

const NUMBER_EDGES = ["top", "left", "bottom", "right"] as const;
const EDGE_NAMES = { top: "Top", left: "Left", bottom: "Bottom", right: "Right" };

function widgetDecorations(state: EditorState, options: WidgetOptions) {
  const parts = state.field(ideogramPartsField);
  const live = state.field(liveField);
  const editable = options.handlers !== null;
  const found: Range<Decoration>[] = [];
  const put = (
    at: number,
    side: -1 | 1,
    kind: CaptionWidgetKind,
    index: number,
    data = "",
    bounds: IdeogramBoxBounds | null = null,
  ) =>
    found.push(
      Decoration.widget({
        widget: new CaptionWidget(kind, index, data, options, bounds),
        side,
      }).range(at),
    );
  // Keeps a widget on one line with its text; it holds only what stands inside, so it reaches past.
  const tie = (from: number, to: number) => {
    if (to > from) {
      found.push(Decoration.mark({ class: "cm-widget-tie", inclusive: true }).range(from, to));
    }
  };

  for (const element of parts.elements) {
    const { index, box } = element;
    put(element.from, -1, "number", index, box?.bounds ? "boxed" : "");
    tie(Math.max(0, element.from - 1), element.from + 1);
    if (index === live.active || index === live.hot) {
      const lines = Decoration.line({
        class: index === live.active ? "cm-element cm-element--active" : "cm-element",
        attributes: { style: `--widget-color: ${ideogramBoxColor(index)}` },
      });
      for (let line = state.doc.lineAt(element.from); ; line = state.doc.line(line.number + 1)) {
        found.push(lines.range(line.from));
        if (line.to >= element.to || line.number === state.doc.lines) break;
      }
    }
    if (box) {
      tie(box.property, box.numbers[0]?.to ?? box.from + 1);
      const { bounds } = box;
      put(box.from, -1, "box", index, bounds ? Object.values(bounds).join() : "", bounds);
      if (box.numbers.length === 4 && editable) {
        box.numbers.forEach(({ from, to }, edge) =>
          found.push(
            Decoration.mark({
              class: "cm-box-number",
              attributes: {
                "data-element": String(index),
                "data-edge": NUMBER_EDGES[edge],
                "data-tip": `${EDGE_NAMES[NUMBER_EDGES[edge]]}, of 1000. Drag to change`,
              },
            }).range(from, to),
          ),
        );
      }
    } else if (editable && element.typeEnd !== null) {
      put(element.from + 1, 1, "add-box", index);
    }
  }
  parts.colors.forEach((color, index) => {
    tie(color.from, color.to);
    put(color.from + 1, -1, "color", index, color.value);
  });
  if (editable) {
    parts.palettes.forEach((palette, index) => {
      if (palette.count < palette.max) put(palette.to - 1, -1, "add-color", index);
      if (palette.count > 0) tie(palette.to - 2, palette.to);
    });
    parts.choices.forEach((choice, index) => {
      tie(choice.from, Math.min(choice.to + 1, state.doc.length));
      put(choice.to, 1, "choice", index);
    });
    if (parts.list) {
      put(parts.elements.at(-1)?.to ?? parts.list.to - 1, 1, "add-element", parts.elements.length);
    }
  }
  return Decoration.set(found, true);
}

const MAX_FOLD_TEXT = 34;

/** What a folded part holds, in a few words. */
export function foldSummary(state: EditorState, range: { from: number }): string {
  const { elements, list } = state.field(ideogramPartsField);
  const count = (number: number, noun: string) => `${number} ${noun}${number === 1 ? "" : "s"}`;
  const element = elements.find((part) => part.from === range.from - 1);
  if (element) {
    if (!element.name) return "no description";
    return element.name.length > MAX_FOLD_TEXT
      ? `${element.name.slice(0, MAX_FOLD_TEXT - 1).trimEnd()}…`
      : element.name;
  }
  if (list?.from === range.from - 1) return count(elements.length, "element");
  const inner = syntaxTree(state).resolveInner(range.from, -1);
  const node = inner.name === "Object" || inner.name === "Array" ? inner : inner.parent;
  return node?.name === "Array"
    ? count(values(node).length, "item")
    : count(node?.getChildren("Property").length ?? 0, "key");
}

const describedFolds = codeFolding({
  preparePlaceholder: foldSummary,
  placeholderDOM(_view, onclick, summary: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.className = "cm-widget cm-widget--fold";
    button.textContent = summary;
    button.setAttribute("aria-label", `Unfold: ${summary}`);
    button.onclick = onclick;
    return button;
  },
});

/** Pixels before a press on a number is a drag, so a click still places the cursor. */
const DRAG_START = 3;
const MIN_BOX_SIZE = 10;

/** The bounds with one edge moved, kept on the grid and on its side of the opposite edge. */
export function moveEdge(
  bounds: IdeogramBoxBounds,
  edge: keyof IdeogramBoxBounds,
  value: number,
): IdeogramBoxBounds {
  const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;
  const other = bounds[opposite[edge]];
  const limited =
    edge === "top" || edge === "left"
      ? Math.max(0, Math.min(value, other - MIN_BOX_SIZE))
      : Math.min(1000, Math.max(value, other + MIN_BOX_SIZE));
  return { ...bounds, [edge]: limited };
}

/** Dragging a box's number sideways changes it, one step for each pixel. */
const dragBoxNumbers = EditorView.domEventHandlers({
  pointerdown(event, view) {
    const number =
      event.target instanceof Element && event.button === 0
        ? event.target.closest<HTMLElement>(".cm-box-number")
        : null;
    if (!number) return false;
    const index = Number(number.dataset.element);
    const edge = number.dataset.edge as keyof IdeogramBoxBounds;
    const bounds = view.state.field(ideogramPartsField).elements[index]?.box?.bounds;
    if (!bounds) return false;
    const startX = event.clientX;
    let dragging = false;
    const move = (moved: PointerEvent) => {
      const distance = Math.round(moved.clientX - startX);
      if (!dragging && Math.abs(distance) < DRAG_START) return;
      dragging = true;
      moved.preventDefault();
      setBox(view, index, moveEdge(bounds, edge, bounds[edge] + distance));
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return false;
  },
  mousedown(event) {
    // Selecting text would fight the drag; the cursor is still placed on the way up.
    return (
      event.button === 0 &&
      event.detail === 1 &&
      event.target instanceof Element &&
      event.target.closest(".cm-box-number") !== null
    );
  },
  mouseup(event, view) {
    if (!(event.target instanceof Element) || !event.target.closest(".cm-box-number")) return false;
    if (event.button !== 0 || event.detail !== 1) return false;
    const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (at === null) return false;
    view.focus();
    view.dispatch({ selection: { anchor: at } });
    return true;
  },
});

/** Widgets, described folds and joined undo steps for an Ideogram caption. */
export function captionWidgets(options: WidgetOptions): Extension {
  const { folding = true, history = true } = options;
  return [
    ideogramPartsField,
    liveField,
    EditorView.decorations.compute([ideogramPartsField, liveField], (state) =>
      widgetDecorations(state, options),
    ),
    folding ? describedFolds : [],
    options.handlers ? [history ? widgetHistory : [], dragBoxNumbers] : [],
  ];
}

/** The widget to open for the value at `position`, as Ctrl+Space does. */
export function widgetAt(
  state: EditorState,
  position: number,
): { kind: "box" | "color" | "choice"; index: number } | null {
  const { elements, colors, choices } = state.field(ideogramPartsField);
  const inside = (part: { from: number; to: number }) =>
    position >= part.from && position <= part.to;
  const box = elements.find((element) => element.box && inside(element.box));
  if (box) return { kind: "box", index: box.index };
  const color = colors.findIndex(inside);
  if (color >= 0) return { kind: "color", index: color };
  const choice = choices.findIndex(inside);
  return choice >= 0 ? { kind: "choice", index: choice } : null;
}

/** Which element the position is in, by its place in `elements`; `null` outside one. */
export function elementAt(state: EditorState, position: number): number | null {
  const { elements } = state.field(ideogramPartsField);
  return elements.find((part) => position > part.from && position < part.to)?.index ?? null;
}

/** Puts the cursor in an element and brings it into view, without taking the focus. */
export function revealElement(view: EditorView, index: number): void {
  const element = view.state.field(ideogramPartsField).elements[index];
  if (!element) return;
  view.dispatch({
    selection: { anchor: element.from + 1 },
    effects: EditorView.scrollIntoView(element.from, { y: "nearest", yMargin: 60 }),
  });
}

/**
 * Tells the latest `onChange` which element the cursor is in. Only while the editor has focus: an
 * element stays chosen when the focus moves on to its panel or the picture.
 */
export function reportElementAtCursor(onChange: {
  readonly current: ((index: number | null) => void) | undefined;
}): Extension {
  return EditorView.updateListener.of((update) => {
    if (!update.selectionSet && !update.focusChanged) return;
    if (!update.view.hasFocus) return;
    onChange.current?.(elementAt(update.state, update.state.selection.main.head));
  });
}
