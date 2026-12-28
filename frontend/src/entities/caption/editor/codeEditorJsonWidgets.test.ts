import { undo } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { foldAll } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  addColor,
  addElement,
  removeBox,
  removeColor,
  setBox,
  setChoice,
  setColor,
} from "./codeEditorJsonEdits";
import {
  captionWidgets,
  elementAt,
  moveEdge,
  revealElement,
  setLiveElements,
  widgetAt,
  type CaptionWidgetHandlers,
} from "./codeEditorJsonWidgets";

// The setup file stubs the editor for component tests; this needs the real one.
vi.unmock("@codemirror/lang-json");
vi.unmock("@codemirror/state");
vi.unmock("@codemirror/view");
vi.unmock("@/entities/caption/editor/codeEditorIdeogramParts");
vi.unmock("@/entities/caption/editor/codeEditorJsonEdits");
vi.unmock("@/entities/caption/editor/codeEditorJsonWidgets");

const CAPTION = `{
  "high_level_description": "A street.",
  "style_description": { "medium": "photograph", "color_palette": ["#F2C9A0"] },
  "compositional_deconstruction": {
    "background": "",
    "elements": [
      {
        "type": "obj",
        "bbox": [100, 200, 300, 400],
        "desc": "A red door."
      },
      { "type": "text", "text": "OPEN" }
    ]
  }
}`;

let view: EditorView | null = null;

function open(text = CAPTION, editable = true) {
  const handlers = {
    onUse: vi.fn<CaptionWidgetHandlers["onUse"]>(),
    onHot: vi.fn<CaptionWidgetHandlers["onHot"]>(),
  };
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: text,
      extensions: [
        json(),
        captionWidgets({ aspect: 1.5, handlers: editable ? { current: handlers } : null }),
      ],
    }),
  });
  return { view, handlers, text: () => view!.state.doc.toString() };
}

const labels = (root: ParentNode) =>
  [...root.querySelectorAll(".cm-widget")].map((widget) => widget.getAttribute("aria-label"));

afterEach(() => {
  view?.destroy();
  view = null;
});

describe("captionWidgets", () => {
  it("puts a widget beside every value it can change", () => {
    const { view: editor } = open();

    expect(labels(editor.dom)).toEqual([
      "Choose a value",
      "Color #F2C9A0",
      "Add a color",
      "Element 1",
      "Choose a value",
      "Box of element 1",
      "Element 2",
      "Draw a box for this element",
      "Choose a value",
      "Add an element",
    ]);
  });

  it("only shows what the text holds where it cannot be edited", () => {
    const { view: editor } = open(CAPTION, false);
    const widgets = [...editor.dom.querySelectorAll(".cm-widget")];

    expect(widgets.map((widget) => widget.tagName)).toEqual(["SPAN", "SPAN", "SPAN", "SPAN"]);
    expect(widgets.every((widget) => widget.getAttribute("aria-hidden") === "true")).toBe(true);
  });

  it("reports the widget that is pressed or pointed at", () => {
    const { view: editor, handlers } = open();
    const box = editor.dom.querySelector<HTMLElement>('[aria-label="Box of element 1"]')!;

    box.click();
    box.dispatchEvent(new Event("pointerenter"));

    expect(handlers.onUse).toHaveBeenCalledWith("box", 0, box);
    expect(handlers.onHot).toHaveBeenCalledWith(0);
  });

  it("marks the lines of the chosen element", () => {
    const { view: editor } = open();

    editor.dispatch({ effects: setLiveElements.of({ active: 0, hot: null }) });

    expect(editor.dom.querySelectorAll(".cm-element--active")).toHaveLength(5);
  });

  it("describes what a fold hides", () => {
    const { view: editor } = open();

    foldAll(editor);

    expect(editor.dom.querySelector(".cm-widget--fold")?.textContent).toMatch(/keys$/);
  });
});

describe("edits", () => {
  it("writes a moved box on the grid and takes a whole drag back at once", () => {
    const { view: editor, text } = open();

    for (const left of [201.4, 210, 250]) {
      setBox(editor, 0, { top: -20, left, bottom: 300, right: 400 });
    }

    expect(text()).toContain('"bbox": [0, 250, 300, 400]');
    undo(editor);
    expect(text()).toBe(CAPTION);
  });

  it("adds a box after the type, laid out like the element", () => {
    const { view: editor, text } = open(
      CAPTION.replace('"bbox": [100, 200, 300, 400],\n        ', ""),
    );

    setBox(editor, 0, { top: 1, left: 2, bottom: 3, right: 4 });
    setBox(editor, 1, { top: 5, left: 6, bottom: 7, right: 8 });

    expect(text()).toContain('"type": "obj",\n        "bbox": [1, 2, 3, 4],\n        "desc"');
    expect(text()).toContain('{ "type": "text", "bbox": [5, 6, 7, 8], "text": "OPEN" }');
  });

  it("removes a box or a color together with its comma", () => {
    const { view: editor, text } = open();

    removeBox(editor, 0);
    removeColor(editor, 0);

    expect(text()).toContain('"type": "obj",\n        "desc": "A red door."');
    expect(text()).toContain('"color_palette": []');
    expect(() => JSON.parse(text()) as unknown).not.toThrow();
  });

  it("changes a color and a fixed value, and adds a color", () => {
    const { view: editor, text } = open();

    setColor(editor, 0, "#101010");
    expect(addColor(editor, 0, "#202020")).toBe(1);
    setChoice(editor, 0, "painting");

    expect(text()).toContain('"medium": "painting", "color_palette": ["#101010", "#202020"]');
  });

  it("adds an element to a filled and to an empty list, with the cursor in its description", () => {
    const filled = open();
    addElement(filled.view);
    const { head } = filled.view.state.selection.main;
    expect(filled.text().slice(head - 9, head + 1)).toBe('"desc": ""');
    expect(JSON.parse(filled.text()).compositional_deconstruction.elements).toHaveLength(3);
    filled.view.destroy();

    const empty = open(
      '{\n  "high_level_description": "",\n  "compositional_deconstruction": {\n    "elements": []\n  }\n}',
    );
    addElement(empty.view);
    expect(JSON.parse(empty.text()).compositional_deconstruction.elements).toEqual([
      { type: "obj", bbox: [350, 350, 650, 650], desc: "" },
    ]);
  });
});

describe("the text around the cursor", () => {
  it("names the element and the widget there", () => {
    const { view: editor } = open();

    expect(elementAt(editor.state, CAPTION.indexOf("A red door"))).toBe(0);
    expect(elementAt(editor.state, 3)).toBeNull();
    expect(widgetAt(editor.state, CAPTION.indexOf("300"))).toEqual({ kind: "box", index: 0 });
    expect(widgetAt(editor.state, CAPTION.indexOf("#F2C9A0"))).toEqual({ kind: "color", index: 0 });
    expect(widgetAt(editor.state, 3)).toBeNull();
  });

  it("moves to an element chosen elsewhere", () => {
    const { view: editor } = open();

    revealElement(editor, 1);

    expect(elementAt(editor.state, editor.state.selection.main.head)).toBe(1);
  });
});

describe("moveEdge", () => {
  const box = { top: 100, left: 100, bottom: 200, right: 200 };

  it("keeps an edge on the grid and on its side of the other", () => {
    expect(moveEdge(box, "top", 500).top).toBe(190);
    expect(moveEdge(box, "left", -5).left).toBe(0);
    expect(moveEdge(box, "right", 5).right).toBe(110);
    expect(moveEdge(box, "bottom", 2000).bottom).toBe(1000);
  });
});
