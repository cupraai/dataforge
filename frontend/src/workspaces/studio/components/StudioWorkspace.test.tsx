import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ComfyPresetSummary, StudioProject } from "@/shared/types";
import { HOME_PATH } from "@/test/fixtures";
import { makeItem } from "@/test/galleryItemDialog";
import { installMockBackend } from "@/test/mockBackend";
import { renderWithProviders } from "@/test/renderWithProviders";
import { makePart, makePreset, makePrompt, makeReference, makeStory } from "@/test/studio";
import { StudioWorkspace } from "./StudioWorkspace";

const PATH = `${HOME_PATH}\\story.studio-project.json`;

const REFERENCES = [
  makeReference("mara", "Mara"),
  makeReference("tomas", "Tomas"),
  makeReference("harbor", "Harbor"),
  makeReference("wind", "Storm wind", { kind: "audio", file: "wind.wav" }),
];
const FILES = ["mara.png", "tomas.png", "harbor.png", "wind.wav", "lantern.png"].map((name) =>
  makeItem(name),
);

async function openStudio(
  story: Partial<StudioProject> = {},
  presets: ComfyPresetSummary[] = [makePreset()],
) {
  const project = makeStory({ references: REFERENCES, ...story });
  const backend = installMockBackend({
    studioProjects: [{ path: PATH, folder: HOME_PATH, project }],
    comfyPresets: presets,
  });
  const onExit = vi.fn<() => void>();
  renderWithProviders(<StudioWorkspace path={PATH} items={FILES} onExit={onExit} />);
  // What its workflow takes is known once the presets are read.
  await screen.findByText(/^Takes |not in the presets folder/);
  const user = userEvent.setup();
  /** Leaves, which saves everything first, and reads what is in the file then. */
  const saved = async () => {
    await user.click(screen.getByRole("button", { name: "Back to gallery" }));
    await waitFor(() => expect(onExit).toHaveBeenCalled());
    return backend.savedStory(PATH)!;
  };
  return { user, saved, backend, onExit };
}

const row = (number: number) =>
  screen.getByRole("article", { name: new RegExp(`^Prompt ${number},`) });
const text = (number: number) => screen.getByRole("combobox", { name: `Prompt ${number}` });
const prompts = () => screen.queryAllByRole("combobox", { name: /^Prompt \d+$/ });
const status = () => screen.getByRole("contentinfo", { name: "Status" });
const promptsIn = (story: StudioProject) => story.items.filter((item) => item.type === "prompt");
const order = (story: StudioProject) => story.items.map((item) => item.id).join(" ");

describe("a project without a prompt", () => {
  it("starts with the one written on its empty page, and what it names", async () => {
    const { user, saved } = await openStudio();

    const first = await screen.findByRole("combobox", { name: "First prompt" });
    expect(screen.getByRole("button", { name: "Add prompt" })).toBeDisabled();
    await user.click(first);
    await user.paste("Dusk. ");
    await user.keyboard("@to");
    expect(screen.getByRole("option", { name: "Tomas" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    expect(first).toHaveValue("Dusk. @Tomas ");
    await user.click(screen.getByRole("button", { name: "Add prompt" }));

    expect(text(1)).toHaveFocus();
    const [prompt] = promptsIn(await saved());
    expect(prompt).toMatchObject({
      text: "Dusk. @Tomas ",
      workflow_id: "w1",
      references: { "Image 1": "tomas" },
    });
  });

  it("takes a list written elsewhere, one prompt per paragraph", async () => {
    const { user, saved } = await openStudio();

    await user.click(await screen.findByRole("button", { name: "Paste a list" }));
    const dialog = screen.getByRole("dialog", { name: "Paste prompts" });
    await user.click(within(dialog).getByRole("textbox", { name: "Prompts" }));
    await user.paste("@Mara at the quay.\n\nRain, @Storm wind rising.");
    await user.click(within(dialog).getByRole("button", { name: "Add 2 prompts" }));

    expect(prompts().map((field) => (field as HTMLTextAreaElement).value)).toEqual([
      "@Mara at the quay.",
      "Rain, @Storm wind rising.",
    ]);
    expect(within(row(2)).getByRole("button", { name: "Audio 1: Storm wind" })).toBeInTheDocument();
    expect(status()).toHaveTextContent("2 prompts added at the end.");
    expect(promptsIn(await saved())).toHaveLength(2);
  });
});

describe("a first prompt that was not added", () => {
  it("is kept when the project is left", async () => {
    const { user, saved } = await openStudio();

    await user.click(await screen.findByRole("combobox", { name: "First prompt" }));
    await user.paste("A lighthouse at dawn.");

    expect(promptsIn(await saved()).map((prompt) => prompt.text)).toEqual([
      "A lighthouse at dawn.",
    ]);
  });

  it("comes before a list that is pasted", async () => {
    const { user, saved } = await openStudio();

    await user.click(await screen.findByRole("combobox", { name: "First prompt" }));
    await user.paste("One");
    await user.click(screen.getByRole("button", { name: "Paste a list" }));
    const dialog = screen.getByRole("dialog", { name: "Paste prompts" });
    await user.click(within(dialog).getByRole("textbox", { name: "Prompts" }));
    await user.paste("Two\n\nThree");
    await user.click(within(dialog).getByRole("button", { name: "Add 2 prompts" }));

    expect(promptsIn(await saved()).map((prompt) => prompt.text)).toEqual(["One", "Two", "Three"]);
  });
});

describe("a prompt's references", () => {
  const items = [makePrompt("p1", { references: { "Image 1": "mara", "Image 2": "tomas" } })];

  it("keep their slot when one is taken out, until its gap is closed", async () => {
    const { user, saved } = await openStudio({ items });

    await user.click(within(row(1)).getByRole("button", { name: "Unplug Mara" }));
    expect(within(row(1)).getByRole("button", { name: "Image 1, empty" })).toBeInTheDocument();
    expect(within(row(1)).getByRole("button", { name: "Image 2: Tomas" })).toBeInTheDocument();

    await user.click(within(row(1)).getByRole("button", { name: "Close the gap at Image 1" }));
    expect(promptsIn(await saved())[0].references).toEqual({ "Image 1": "tomas" });
  });

  it("are picked one after the other for the slots that are free", async () => {
    const { user, saved } = await openStudio({ items: [makePrompt("p1")] });

    await user.click(within(row(1)).getByRole("button", { name: "Add images" }));
    const picker = screen.getByRole("dialog", { name: "Image" });
    await user.click(within(picker).getByRole("button", { name: "Image 2: empty" }));
    await user.click(within(picker).getByRole("button", { name: "Harbor" }));
    await user.click(within(picker).getByRole("button", { name: "Mara" }));

    expect(promptsIn(await saved())[0].references).toEqual({
      "Image 2": "harbor",
      "Image 3": "mara",
    });
  });

  it("are plugged in when the text names them in full, and stay out once unplugged", async () => {
    const { user, saved } = await openStudio({ items: [makePrompt("p1")] });

    await user.click(text(1));
    await user.keyboard("@Mara walks");
    const chip = () => within(row(1)).queryByRole("button", { name: "Image 1: Mara" });
    expect(chip()).toBeInTheDocument();

    await user.click(within(row(1)).getByRole("button", { name: "Unplug Mara" }));
    await user.click(text(1));
    await user.keyboard(" on");
    expect(chip()).not.toBeInTheDocument();
    expect(promptsIn(await saved())[0].text).toBe("@Mara walks on");
  });

  it("come from the shelf by dragging, or say why they cannot", async () => {
    const stills = makePreset({ references: [{ name: "Image 1", kind: "image" }] });
    const { saved } = await openStudio({ items: [makePrompt("p1")] }, [stills]);
    const drag = (name: RegExp) => {
      const dataTransfer = { setData: vi.fn<() => void>(), effectAllowed: "" };
      vi.useFakeTimers();
      fireEvent.dragStart(screen.getByRole("button", { name }), { dataTransfer });
      act(() => {
        vi.runAllTimers();
      });
      vi.useRealTimers();
      fireEvent.drop(row(1), { dataTransfer });
    };

    drag(/^Harbor, image/);
    expect(within(row(1)).getByRole("button", { name: "Image 1: Harbor" })).toBeInTheDocument();
    drag(/^Mara, image/);
    expect(status()).toHaveTextContent("story_refs takes only one.");
    drag(/^Storm wind, audio/);
    expect(status()).toHaveTextContent("story_refs takes no audio files.");
    expect(promptsIn(await saved())[0].references).toEqual({ "Image 1": "harbor" });
  });
});

describe("the shelf", () => {
  it("renames a reference where the prompts say it, and refuses a name that is taken", async () => {
    const { user, saved } = await openStudio({
      items: [makePrompt("p1", { text: "@Mara and @Tomas." })],
    });

    await user.click(screen.getByRole("button", { name: /^Mara, image/ }));
    const name = screen.getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "tomas");
    expect(screen.getByRole("alert")).toHaveTextContent("Another reference has this name.");
    await user.clear(name);
    await user.type(name, "Ada{Enter}");

    expect(text(1)).toHaveValue("@Ada and @Tomas.");
    const story = await saved();
    expect(story.references.map((reference) => reference.name)).toContain("Ada");
  });

  it("puts a reference into every prompt, behind the ones a prompt has itself", async () => {
    const { user, saved } = await openStudio({
      items: [makePrompt("p1", { references: { "Image 1": "mara" } }), makePrompt("p2")],
    });

    await user.click(screen.getByRole("button", { name: /^Harbor, image/ }));
    await user.click(screen.getByRole("checkbox", { name: "Use in every prompt" }));

    const shared = (number: number) =>
      within(row(number)).getByRole("img", { name: /every prompt/ });
    expect(shared(1)).toHaveAccessibleName("Image 2: Harbor, in every prompt");
    expect(shared(2)).toHaveAccessibleName("Image 1: Harbor, in every prompt");
    expect(promptsIn(await saved())[1].references).toEqual({});
  });

  it("adds files of the folder that are not in the project yet", async () => {
    const { user, saved } = await openStudio();

    await user.click(screen.getByRole("button", { name: "Add references" }));
    const picker = screen.getByRole("dialog", { name: "Add references" });
    await user.keyboard("lan{Enter}");
    expect(within(picker).getByText("No files match.")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    const story = await saved();
    expect(story.references.at(-1)).toMatchObject({
      name: "Lantern",
      kind: "image",
      file: "lantern.png",
    });
  });

  it("marks a file that is gone and takes another in its place", async () => {
    const gone = makeReference("gone", "Gate", { file: "gate.png" });
    const { user, saved } = await openStudio({ references: [...REFERENCES, gone] });

    await user.click(screen.getByRole("button", { name: /^Gate, file missing/ }));
    expect(screen.getByText(/gate.png is not in the folder any more/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Replace..." }));
    await user.keyboard("{Enter}");

    expect(status()).toHaveTextContent("Gate shows lantern.png now.");
    expect((await saved()).references.at(-1)).toMatchObject({ name: "Gate", file: "lantern.png" });
  });
});

describe("parts", () => {
  const items = [makePrompt("p1"), makePrompt("p2"), makePart("night", "Night"), makePrompt("p3")];

  it("start between two prompts and take the ones below, or are taken back with Escape", async () => {
    const { user, saved } = await openStudio({ items });
    const start = () => within(row(1)).getByRole("button", { name: "Start a part here" });

    await user.click(start());
    const names = () => screen.getAllByRole("textbox", { name: "Part name" });
    expect(names()[0]).toHaveFocus();
    expect(status()).toHaveTextContent("1 prompt below it belongs to the new part.");
    await user.keyboard("{Escape}");
    expect(names()).toHaveLength(1);

    await user.click(start());
    await user.keyboard("Arrival{Enter}");
    const story = await saved();
    expect(story.items.map((item) => (item.type === "part" ? item.name : item.id))).toEqual([
      "p1",
      "Arrival",
      "p2",
      "Night",
      "p3",
    ]);
  });

  it("go with their prompts or without them, and come back with Undo", async () => {
    const { user, saved } = await openStudio({ items });
    const choose = async (name: RegExp) => {
      await user.click(screen.getByRole("button", { name: "More for Night" }));
      await user.click(screen.getByRole("menuitem", { name }));
    };

    await choose(/^Delete part and 1 prompt/);
    expect(prompts()).toHaveLength(2);
    await user.click(within(status()).getByRole("button", { name: "Undo" }));
    expect(prompts()).toHaveLength(3);

    await choose(/^Remove the heading/);
    expect(status()).toHaveTextContent("1 prompt of Night is without a part now.");
    expect(order(await saved())).toBe("p1 p2 p3");
  });

  it("fold away, and open again for a prompt that is gone to", async () => {
    const { user } = await openStudio({
      items: items.map((item) =>
        item.id === "p3" ? makePrompt("p3", { references: { "Image 1": "mara" } }) : item,
      ),
    });

    await user.click(screen.getByRole("button", { name: "Fold Night" }));
    expect(prompts()).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: /^Mara, image/ }));
    await user.click(screen.getByRole("button", { name: "Go to prompt 3" }));
    expect(prompts()).toHaveLength(3);
  });
});

describe("moving and undoing", () => {
  const items = [
    makePrompt("p1", { text: "One" }),
    makePrompt("p2", { text: "Two" }),
    makePart("night", "Night"),
    makePrompt("p3", { text: "Three" }),
    makePart("day", "Day"),
  ];

  it("moves a prompt by its menu", async () => {
    const { user, saved } = await openStudio({ items });
    const choose = async (number: number, role: string, name: string) => {
      await user.click(screen.getByRole("button", { name: `More for prompt ${number}` }));
      await user.click(screen.getByRole(role, { name }));
    };

    await choose(1, "menuitem", "Move down");
    await choose(3, "menuitemradio", "Day");
    expect(status()).toHaveTextContent("Untitled moved to the end of Day.");
    expect(order(await saved())).toBe("p2 p1 night day p3");
  });

  it("undoes a stretch of typing as one step, from inside the text too", async () => {
    const { user, saved } = await openStudio({ items });

    await user.click(text(1));
    await user.keyboard(" more");
    expect(text(1)).toHaveValue("One more");
    await user.keyboard("{Control>}z{/Control}");
    expect(text(1)).toHaveValue("One");
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(text(1)).toHaveValue("One more");
    expect(promptsIn(await saved())[0].text).toBe("One more");
  });

  it("goes from prompt to prompt with Alt and the arrows", async () => {
    const { user } = await openStudio({ items });

    await user.click(text(2));
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(text(3)).toHaveFocus();
    await user.keyboard("{Alt>}{ArrowUp}{ArrowUp}{/Alt}");
    expect(text(1)).toHaveFocus();
  });
});

describe("the render settings", () => {
  const settings = () => within(screen.getByRole("complementary", { name: "Render settings" }));

  it("share a value, which a prompt can have its own of once it has the field", async () => {
    const { user, saved } = await openStudio({ items: [makePrompt("p1"), makePrompt("p2")] });

    const steps = await settings().findByRole("textbox", { name: "Steps" });
    expect(steps).toHaveAttribute("placeholder", "20");
    await user.type(steps, "30{Enter}");
    await user.click(settings().getByRole("checkbox", { name: "Set Steps on each prompt" }));
    const own = within(row(2)).getByRole("textbox", { name: "Steps" });
    expect(own).toHaveAttribute("placeholder", "30");
    await user.type(own, "12{Enter}");
    await user.type(settings().getByRole("textbox", { name: "Added to every prompt" }), "Gouache.");

    const story = await saved();
    expect(story.shared_text).toBe("Gouache.");
    expect(story.workflows[0]).toMatchObject({
      inputs: { Steps: 30 },
      per_prompt: ["Seed", "Steps"],
    });
    expect(promptsIn(story).map(({ inputs }) => inputs)).toEqual([{}, { Steps: 12 }]);
  });

  it("say when the preset is gone, and keep what the prompts have", async () => {
    const { user, saved } = await openStudio(
      { items: [makePrompt("p1", { references: { "Image 2": "mara" } })] },
      [makePreset({ name: "other_refs" })],
    );

    expect(await settings().findByText(/not in the presets folder any more/)).toBeInTheDocument();
    expect(within(row(1)).getByRole("button", { name: "Image 2: Mara" })).toBeInTheDocument();
    await user.selectOptions(settings().getByRole("combobox"), "other_refs");
    expect(settings().queryByText(/not in the presets folder/)).not.toBeInTheDocument();

    const story = await saved();
    expect(story.workflows[0].preset).toBe("other_refs");
    expect(promptsIn(story)[0].references).toEqual({ "Image 2": "mara" });
  });
});

describe("the project", () => {
  it("is deleted with its changes, after asking", async () => {
    const { user, backend, onExit } = await openStudio({ items: [makePrompt("p1")] });

    await user.click(screen.getByRole("button", { name: "Project" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete project..." }));
    const dialog = screen.getByRole("alertdialog", { name: "Delete this Studio project?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete project" }));

    await waitFor(() => expect(onExit).toHaveBeenCalled());
    expect(backend.savedStory(PATH)).toBeUndefined();
  });

  it("says why it cannot be opened", async () => {
    installMockBackend();
    const onExit = vi.fn<() => void>();
    renderWithProviders(<StudioWorkspace path={PATH} items={FILES} onExit={onExit} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Studio could not open the project: Project not found",
    );
    await userEvent.click(screen.getByRole("button", { name: "Back to gallery" }));
    expect(onExit).toHaveBeenCalled();
  });
});
