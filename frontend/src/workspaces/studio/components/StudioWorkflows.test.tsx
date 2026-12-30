import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import * as studioProjectsApi from "@/entities/project/api/studioProjects";
import { ApiError } from "@/shared/api/http";
import { openStudio, promptsIn, STUDIO_PATH } from "@/test/openStudio";
import { makePart, makePreset, makePrompt, makeStory, makeTake } from "@/test/studio";

const stills = makePreset({
  name: "stills",
  inputs: [{ name: "Width", kind: "integer", default: 1024 }],
  references: [{ name: "Image 1", kind: "image" }],
});
const presets = [makePreset(), stills];
const [clips] = makeStory().workflows;
const both = [clips, { ...clips, id: "w2", preset: "stills" }];
const quay = makePrompt("quay", {
  title: "The quay",
  text: "A quay.",
  references: { "Image 1": "mara", "Image 2": "tomas" },
});
const storm = makePrompt("storm", { title: "The storm", text: "A storm." });

const row = (number: number) =>
  screen.getByRole("article", { name: new RegExp(`^Prompt ${number},`) });
const settings = () => within(screen.getByRole("complementary", { name: "Render settings" }));
const status = () => screen.getByRole("contentinfo", { name: "Status" });

describe("several workflows", () => {
  it("are added in the settings and chosen on a prompt, whose references move along", async () => {
    const { user, saved } = await openStudio({ items: [quay, storm] }, presets);

    await user.click(settings().getByRole("button", { name: "Add a workflow" }));
    await user.click(screen.getByRole("menuitem", { name: "stills" }));
    expect(settings().getByRole("radio", { name: /^stills/ })).toBeChecked();
    expect(settings().getByText("Width")).toBeInTheDocument();

    await user.click(within(row(1)).getByRole("button", { name: "More for prompt 1" }));
    await user.click(screen.getByRole("menuitemradio", { name: "stills" }));
    expect(status()).toHaveTextContent(
      "The quay is rendered with stills now. It has no slot for Tomas.",
    );
    // Only the one that differs from the rest says what renders it.
    expect(within(row(1)).getByText("stills")).toBeInTheDocument();
    expect(within(row(2)).queryByText("story_refs")).not.toBeInTheDocument();

    const story = await saved();
    const added = story.workflows[1];
    expect(added).toMatchObject({ preset: "stills", per_prompt: ["Seed"] });
    expect(promptsIn(story)[0]).toMatchObject({
      workflow_id: added.id,
      references: { "Image 1": "mara" },
    });
  });

  it("show the settings of the prompt that is worked on, until another one is picked", async () => {
    const items = [quay, { ...storm, workflow_id: "w2" }];
    const { user } = await openStudio({ items, workflows: both }, presets);

    await user.click(within(row(2)).getByRole("combobox", { name: "Prompt 2" }));
    expect(settings().getByRole("radio", { name: /^stills/ })).toBeChecked();
    await user.click(settings().getByRole("radio", { name: /^story_refs/ }));
    expect(settings().getByText("Steps")).toBeInTheDocument();
    await user.click(within(row(1)).getByRole("combobox", { name: "Prompt 1" }));
    await user.click(within(row(2)).getByRole("combobox", { name: "Prompt 2" }));
    expect(settings().getByRole("radio", { name: /^stills/ })).toBeChecked();
  });

  it("can take over a whole part, after which the unused one can go", async () => {
    const items = [makePart("a", "Arrival"), quay, storm];
    const { user, saved } = await openStudio({ items, workflows: both }, presets);

    await user.click(screen.getByRole("button", { name: "More for Arrival" }));
    await user.click(screen.getByRole("menuitemradio", { name: "stills" }));
    expect(status()).toHaveTextContent("2 prompts are rendered with stills now.");
    await user.click(settings().getByRole("button", { name: "Remove story_refs" }));

    const story = await saved();
    expect(story.workflows.map(({ id }) => id)).toEqual(["w2"]);
    expect(promptsIn(story).every(({ workflow_id }) => workflow_id === "w2")).toBe(true);
  });

  it("become one where a preset is chosen that the project has already", async () => {
    const items = [quay, { ...storm, workflow_id: "w2" }];
    const { user, saved } = await openStudio({ items, workflows: both }, presets);

    await user.click(settings().getByRole("button", { name: "Use another preset for story_refs" }));
    await user.click(screen.getByRole("menuitem", { name: /^stills/ }));
    expect(settings().queryByRole("radio")).not.toBeInTheDocument();

    const story = await saved();
    expect(story.workflows.map(({ id }) => id)).toEqual(["w2"]);
    expect(promptsIn(story)[0].references).toEqual({ "Image 1": "mara" });
  });

  it("are offered in Focus and for prompts that are pasted", async () => {
    const { user, saved } = await openStudio({ items: [quay], workflows: both }, presets);

    await user.click(screen.getByRole("button", { name: "Paste a story..." }));
    const dialog = screen.getByRole("dialog", { name: "Paste a story" });
    await user.click(within(dialog).getByRole("textbox", { name: "Story or prompts" }));
    await user.paste("Rain.");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Workflow" }), "stills");
    await user.click(within(dialog).getByRole("button", { name: "Add 1 prompt" }));

    await user.click(screen.getByRole("tab", { name: "Focus" }));
    const choice = screen.getByRole("combobox", { name: "Workflow" });
    expect(choice).toHaveDisplayValue("stills");
    await user.selectOptions(choice, "story_refs");
    expect(promptsIn(await saved()).map(({ workflow_id }) => workflow_id)).toEqual(["w1", "w1"]);
  });
});

describe("making a video project", () => {
  const takes = [makeTake(quay, 1)];

  it("saves the story first, then leaves for the video editor", async () => {
    const make = vi.spyOn(studioProjectsApi, "makeVideoProject").mockResolvedValue({
      path: "C:\\story\\quay-edit.video-project.json",
      skipped: ["loop.gif"],
    });
    const { user, backend, onOpenVideoProject } = await openStudio(
      { items: [quay, storm] },
      presets,
      { takes },
    );

    await user.click(screen.getByRole("textbox", { name: "Title of prompt 1" }));
    await user.keyboard("!");
    await user.click(screen.getByRole("tab", { name: "Story" }));
    await user.click(screen.getByRole("button", { name: "Make a video project" }));

    await waitFor(() =>
      expect(onOpenVideoProject).toHaveBeenCalledWith("C:\\story\\quay-edit.video-project.json"),
    );
    expect(make).toHaveBeenCalledWith(STUDIO_PATH);
    expect(promptsIn(backend.savedStory(STUDIO_PATH)!)[0].title).toBe("The quay!");
    expect(
      await screen.findByText("The video editor cannot use 1 take: loop.gif."),
    ).toBeInTheDocument();
  });

  it("stays and says why when none could be made", async () => {
    vi.spyOn(studioProjectsApi, "makeVideoProject").mockRejectedValue(
      new ApiError(400, "The length of quay.mp4 could not be read"),
    );
    const { user, onOpenVideoProject } = await openStudio({ items: [quay] }, presets, { takes });

    await user.click(screen.getByRole("button", { name: "Project" }));
    await user.click(screen.getByRole("menuitem", { name: /^Make a video project/ }));
    expect(await screen.findByText("The length of quay.mp4 could not be read")).toBeInTheDocument();
    expect(onOpenVideoProject).not.toHaveBeenCalled();
  });
});
