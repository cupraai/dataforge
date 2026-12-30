import { EditorView } from "@codemirror/view";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  DEFAULT_EDITOR_OPTIONS,
  EditorOptionsContext,
  type EditorOptions,
} from "@/entities/preferences/editorPreferences";
import { StudioContext, type StudioContextValue } from "@/workspaces/studio/hooks/studioContext";
import { usePlugs } from "@/workspaces/studio/hooks/usePlugs";
import { presetSlots } from "@/workspaces/studio/lib/slots";
import type { Prompt } from "@/workspaces/studio/lib/story";
import { createStudioView } from "@/workspaces/studio/lib/studioView";
import { makePreset, makePrompt, makeReference } from "@/test/studio";
import { PromptText } from "./PromptText";

vi.unmock("@uiw/react-codemirror");
vi.unmock("@codemirror/state");
vi.unmock("@codemirror/view");
vi.unmock("@codemirror/search");
vi.unmock("@codemirror/lang-json");
vi.unmock("@/entities/caption/editor/codeEditorIdeogramParts");
vi.unmock("@/entities/caption/editor/codeEditorJsonEdits");
vi.unmock("@/entities/caption/editor/codeEditorJsonWidgets");

const mara = makeReference("mara", "Mara", { description: "A lighthouse keeper" });
const tomas = makeReference("tomas", "Tomas", { file: "tomas.png" });
const references = [mara, tomas];
const groups = presetSlots(makePreset());

function Harness({
  initial,
  options = {},
  say = vi.fn<StudioContextValue["say"]>(),
}: {
  initial: Prompt;
  options?: Partial<EditorOptions>;
  say?: StudioContextValue["say"];
}) {
  const [prompt, setPrompt] = useState(initial);
  const [studio] = useState<StudioContextValue>(() => ({
    folder: "/story",
    files: null,
    references,
    workflows: new Map(),
    editor: {
      read: () => {
        throw new Error("unused");
      },
      edit: () => {},
      amend: () => {},
      undo: () => {},
      redo: () => {},
      letGo: () => {},
    },
    renders: {
      start: () => {},
      stop: () => {},
      states: () => new Map(),
    },
    view: createStudioView(),
    say,
  }));

  return (
    <EditorOptionsContext value={{ ...DEFAULT_EDITOR_OPTIONS, ...options }}>
      <StudioContext value={studio}>
        <InnerPrompt prompt={prompt} onType={setPrompt} />
      </StudioContext>
    </EditorOptionsContext>
  );
}

function InnerPrompt({
  prompt,
  onType,
}: {
  prompt: Prompt;
  onType: (change: (current: Prompt) => Prompt) => void;
}) {
  const { rows, plugged } = usePlugs(prompt, groups);
  return (
    <>
      <PromptText
        prompt={prompt}
        groups={groups}
        slotRows={rows}
        plugged={plugged}
        presetName="story_refs"
        label="Prompt 1"
        placeholder="Describe the picture."
        onType={onType}
      />
      <output data-testid="prompt-json">{JSON.stringify(prompt)}</output>
    </>
  );
}

const currentPrompt = () => JSON.parse(screen.getByTestId("prompt-json").textContent) as Prompt;

describe("PromptText with CodeMirror", () => {
  it("renders without line numbers or folding even when lineNumbers is enabled globally", () => {
    const { container } = render(
      <Harness
        initial={makePrompt("p1", {
          text: "subject_definitions:\n<Subject 1> is @Mara from <Picture 1>.\n[Shot 1] Dusk.",
          references: { "Image 1": "mara" },
        })}
        options={{ lineNumbers: true }}
      />,
    );

    const content = screen.getByRole("combobox", { name: "Prompt 1" });
    expect(content).toHaveAttribute("data-story-field", "");
    expect(container.querySelector(".cm-gutters")).toBeNull();
    expect(container.querySelector(".cm-lineNumbers")).toBeNull();
    expect(container.querySelector(".cm-foldGutter")).toBeNull();
    expect(container.querySelector(".cm-studio-section")?.textContent).toBe("subject_definitions:");
    expect(container.querySelector(".cm-studio-tag")?.textContent).toBe("<Subject 1>");
    expect(container.querySelector(".cm-studio-tag--media")?.textContent).toBe("<Picture 1>");
    expect(container.querySelector(".cm-studio-cue")?.textContent).toBe("[Shot 1]");
    expect(container.querySelector(".cm-studio-mention")?.textContent).toBe("@Mara");
    expect(container.querySelector(".cm-studio-ref")).toBeInTheDocument();
  });

  it("plugs a loose mention on + Plug click and inspects, swaps, or unplugs via the badge widget", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Harness
        initial={makePrompt("p1", {
          text: "@Mara meets @Tomas.",
          references: { "Image 1": "mara" },
        })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Plug in Tomas" }));
    expect(currentPrompt().references).toEqual({ "Image 1": "mara", "Image 2": "tomas" });
    expect(container.querySelector(".cm-studio-plug")).toBeNull();

    // Clicking Mara's inline badge opens the quick popover where the user can swap or unplug.
    await user.click(screen.getByRole("button", { name: "Image 1: Mara" }));
    const popover = screen.getByRole("dialog", { name: "Mara" });
    expect(popover).toHaveTextContent("A lighthouse keeper");

    await user.click(screen.getByRole("button", { name: "Unplug from Image 1" }));
    expect(currentPrompt().references).toEqual({ "Image 2": "tomas" });
    expect(screen.getByRole("button", { name: "Plug in Mara" })).toBeInTheDocument();

    // Clicking Tomas's inline badge and swapping replaces @Tomas with @Mara and plugs Mara in.
    await user.click(screen.getByRole("button", { name: "Image 2: Tomas" }));
    await user.click(screen.getByRole("button", { name: "Mara" }));
    expect(currentPrompt().text).toBe("@Mara meets @Mara.");
    expect(currentPrompt().references).toEqual({ "Image 2": "tomas", "Image 3": "mara" });
  });

  it("opens Ideogram JSON widgets without line numbers or folding and updates the prompt", async () => {
    const user = userEvent.setup();
    const jsonPrompt = JSON.stringify(
      {
        high_level_description: "@Mara at dusk",
        style_description: { medium: "photograph", color_palette: ["#224466"] },
        compositional_deconstruction: {
          background: "harbor",
          elements: [{ type: "obj", bbox: [100, 200, 600, 800], desc: "@Mara" }],
        },
      },
      null,
      2,
    );
    const { container } = render(
      <Harness
        initial={makePrompt("p1", { text: jsonPrompt, references: { "Image 1": "mara" } })}
        options={{ lineNumbers: true }}
      />,
    );

    expect(container.querySelector(".cm-gutters")).toBeNull();
    expect(container.querySelector(".cm-foldGutter")).toBeNull();
    expect(container.querySelector(".cm-widget--color")).toBeInTheDocument();
    expect(container.querySelector(".cm-widget--box")).toBeInTheDocument();
    expect(container.querySelector(".cm-studio-mention")?.textContent).toBe("@Mara");

    // Pick a different medium through the Ideogram choice widget menu.
    const [mediumChoice] = screen.getAllByRole("button", { name: "Choose a value" });
    await user.click(mediumChoice);
    await user.click(screen.getByRole("menuitemradio", { name: "painting" }));

    expect(currentPrompt().text).toContain('"medium": "painting"');
  });

  it("shows a validation note when a JSON prompt is malformed", () => {
    render(<Harness initial={makePrompt("p1", { text: "{ invalid json" })} />);

    expect(screen.getByText(/^Invalid JSON:/)).toBeInTheDocument();
  });

  it("completes @mentions via real CodeMirror view edits without swallowing Ctrl+Z", async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness initial={makePrompt("p1", { text: "" })} />);
    const content = screen.getByRole("combobox", { name: "Prompt 1" });
    const view = EditorView.findFromDOM(content)!;
    vi.spyOn(view, "coordsAtPos").mockReturnValue({ left: 10, right: 10, top: 10, bottom: 26 });

    act(() => {
      view.focus();
      view.dispatch({ changes: { from: 0, insert: "Dusk @to" }, selection: { anchor: 8 } });
    });

    expect(await screen.findByRole("option", { name: "Tomas" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.keyboard("{Enter}");
    await waitFor(() => expect(currentPrompt().text).toBe("Dusk @Tomas "));
    expect(currentPrompt().references).toEqual({ "Image 1": "tomas" });

    // CodeMirror's own history is disabled, so Ctrl+Z reaches Studio's host listener unprevented.
    const onUndo = vi.fn<(event: KeyboardEvent) => void>();
    window.addEventListener("keydown", onUndo);
    fireEvent.keyDown(content, { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
    window.removeEventListener("keydown", onUndo);

    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onUndo.mock.calls[0][0].defaultPrevented).toBe(false);
    expect(container.querySelector(".cm-studio-mention")?.textContent).toBe("@Tomas");
  });
});
