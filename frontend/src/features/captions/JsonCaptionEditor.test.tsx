import { EditorView } from "@codemirror/view";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { JsonCaptionEditor } from "./JsonCaptionEditor";

vi.unmock("@uiw/react-codemirror");
vi.unmock("@codemirror/state");
vi.unmock("@codemirror/view");
vi.unmock("@codemirror/search");
vi.unmock("@codemirror/lang-json");
vi.unmock("@/entities/caption/editor/codeEditorIdeogramParts");
vi.unmock("@/entities/caption/editor/codeEditorJsonEdits");
vi.unmock("@/entities/caption/editor/codeEditorJsonWidgets");

vi.mock("@/entities/edit/pictureColors", () => ({
  pictureColors: () => Promise.resolve(["#112233", "#AABBCC"]),
}));

const CAPTION = `{
  "high_level_description": "A street.",
  "style_description": { "medium": "photograph", "color_palette": ["#112233"] },
  "compositional_deconstruction": {
    "background": "",
    "elements": [
      { "type": "obj", "bbox": [100, 200, 300, 400], "desc": "A red door." },
      { "type": "text", "text": "OPEN" }
    ]
  }
}`;

function Harness({ onActive }: { onActive: (index: number | null) => void }) {
  const [value, setValue] = useState(CAPTION);
  const [active, setActive] = useState<number | null>(null);
  return (
    <>
      <JsonCaptionEditor
        aria-label="Caption"
        value={value}
        picture={{ url: "/picture.png", aspect: 1.5 }}
        activeElement={active}
        onActiveElementChange={(index) => {
          setActive(index);
          onActive(index);
        }}
        onChange={setValue}
      />
      <button type="button" onClick={() => setActive(1)}>
        Choose element 2 on the picture
      </button>
    </>
  );
}

function renderEditor() {
  const onActive = vi.fn<(index: number | null) => void>();
  const { container } = render(<Harness onActive={onActive} />);
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-content")!)!;
  return { view, onActive, text: () => view.state.doc.toString() };
}

describe("JsonCaptionEditor", () => {
  it("changes a box by its numbers and removes it", async () => {
    const user = userEvent.setup();
    const { text, onActive } = renderEditor();

    await user.click(screen.getByRole("button", { name: "Box of element 1" }));
    const panel = await screen.findByRole("dialog", { name: "Box 1" });
    expect(onActive).toHaveBeenLastCalledWith(0);
    const left = within(panel).getByRole("textbox", { name: "Left edge" });
    await user.clear(left);
    await user.type(left, "250{Enter}");
    expect(text()).toContain('"bbox": [100, 250, 300, 400]');

    await user.click(within(panel).getByRole("button", { name: "Remove box" }));
    expect(text()).not.toContain("bbox");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("changes a color, and adds one the palette does not have yet", async () => {
    const user = userEvent.setup();
    const { text } = renderEditor();

    await user.click(screen.getByRole("button", { name: "Color #112233" }));
    const hex = await screen.findByRole("textbox", { name: "Color as hex" });
    await user.clear(hex);
    await user.type(hex, "#abcdef");
    expect(text()).toContain('"color_palette": ["#ABCDEF"]');
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "Add a color" }));
    await waitFor(() => expect(text()).toContain('["#ABCDEF", "#112233"]'));
  });

  it("offers the values a key can have", async () => {
    const user = userEvent.setup();
    const { text } = renderEditor();

    await user.click(screen.getAllByRole("button", { name: "Choose a value" })[0]);
    const menu = await screen.findByRole("menu", { name: "medium" });
    expect(within(menu).getByRole("menuitemradio", { name: "photograph" })).toBeChecked();
    await user.click(within(menu).getByRole("menuitemradio", { name: "painting" }));

    expect(text()).toContain('"medium": "painting"');
  });

  it("follows an element chosen on the picture, and lets go of it on Escape", async () => {
    const user = userEvent.setup();
    const { view, onActive } = renderEditor();

    await user.click(screen.getByRole("button", { name: /on the picture/ }));

    expect(view.dom.querySelectorAll(".cm-element--active")).toHaveLength(1);
    expect(view.state.selection.main.head).toBeGreaterThan(CAPTION.indexOf('{ "type": "text"'));

    fireEvent.keyDown(view.contentDOM, { key: "Escape" });
    expect(onActive).toHaveBeenLastCalledWith(null);
  });
});
