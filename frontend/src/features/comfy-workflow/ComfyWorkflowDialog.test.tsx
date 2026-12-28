import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as api from "@/entities/caption/api/captions";
import { installMockBackend } from "@/test/mockBackend";
import type { EmbeddedGenerateWorkflow } from "@/entities/operation/types";
import type { ComfyOutputBranch, ComfyWorkflowPromptsResponse } from "@/shared/types";
import { ComfyWorkflowDialog } from "./ComfyWorkflowDialog";
import { renderWithQueryClient } from "@/test/queryClient";

function makeBranch(overrides: Partial<ComfyOutputBranch> = {}): ComfyOutputBranch {
  return {
    node_id: "7",
    class_type: "SaveImage",
    label: "Text to Image",
    filename_prefix: "scenery",
    is_preview: false,
    matches_filename: false,
    mismatches: [],
    prompts: [],
    parameters: [],
    loras: [],
    stages: [],
    shared: [],
    map: [],
    ...overrides,
  };
}

function makeResponse(
  overrides: Partial<ComfyWorkflowPromptsResponse> = {},
): ComfyWorkflowPromptsResponse {
  return {
    has_workflow: true,
    branches: [],
    matched_node_id: null,
    orphan_prompts: [],
    has_editor_workflow: false,
    matched_by: [],
    ...overrides,
  };
}

function renderDialog(response: ComfyWorkflowPromptsResponse) {
  vi.spyOn(api, "fetchComfyWorkflowPrompts").mockResolvedValue(response);
  return renderWithQueryClient(
    <ComfyWorkflowDialog
      mediaPath="C:\\Photos\\scenery_00002_.png"
      mediaName="scenery_00002_.png"
      onClose={() => {}}
    />,
  );
}

async function pickOutput(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
  await user.click(screen.getByRole("button", { name: /^Output: / }));
  await user.click(screen.getByRole("menuitemradio", { name }));
}

describe("ComfyWorkflowDialog", () => {
  beforeEach(() => {
    installMockBackend();
    vi.restoreAllMocks();
  });

  it("holds the details' place with a skeleton until the workflow is read", async () => {
    let resolve: (response: ComfyWorkflowPromptsResponse) => void = () => {};
    vi.spyOn(api, "fetchComfyWorkflowPrompts").mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    renderWithQueryClient(
      <ComfyWorkflowDialog mediaPath="C:\\Photos\\a.png" mediaName="a.png" onClose={() => {}} />,
    );

    const skeleton = await screen.findByRole("status", { name: "Loading workflow" });
    expect(skeleton).toHaveAttribute("aria-busy", "true");

    resolve(makeResponse({ branches: [makeBranch()] }));
    expect(
      await screen.findByRole("region", { name: "Settings of this output" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading workflow" })).not.toBeInTheDocument();
  });

  it("opens on the likely output, says why, and marks it in the menu of outputs", async () => {
    const user = userEvent.setup();
    renderDialog(
      makeResponse({
        matched_node_id: "8",
        branches: [
          makeBranch({
            node_id: "8",
            matches_filename: true,
            label: "Text to Image",
            prompts: [
              {
                role: "positive",
                text: "a harbour at night",
                node_id: "3",
                node_title: "Positive Prompt",
                input_name: "positive",
              },
            ],
          }),
          makeBranch({
            node_id: "7",
            label: "Upscale",
            prompts: [
              {
                role: "positive",
                text: "a forest path in fog",
                node_id: "2",
                node_title: "Positive Prompt",
                input_name: "positive",
              },
            ],
          }),
        ],
      }),
    );

    const shown = within(await screen.findByRole("region", { name: "Settings of this output" }));
    expect(shown.getByText("a harbour at night")).toBeInTheDocument();
    expect(shown.queryByText("a forest path in fog")).not.toBeInTheDocument();
    expect(shown.getByText("8, SaveImage")).toBeInTheDocument();
    expect(shown.getByText("scenery")).toBeInTheDocument();
    expect(
      screen.getByText("Name matches, so this output likely made the file."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Output: Text to Image" }));
    expect(screen.getByRole("menuitemradio", { name: /^Text to Image/ })).toHaveTextContent(
      "Likely made this file, node 8",
    );
    await user.click(screen.getByRole("menuitemradio", { name: /^Upscale/ }));
    const comparison = within(screen.getByRole("region", { name: "Settings of this output" }));
    expect(comparison.getByText("a forest path in fog")).toBeInTheDocument();
    expect(screen.getByText("Nothing links this output to the file.")).toBeInTheDocument();
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
  });

  it("offers Generate only for an output that loads no file, and closes before handing it over", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    const onGenerate = vi.fn<(workflow: EmbeddedGenerateWorkflow) => void>();
    const generation = {
      accepts_prompt: true,
      accepts_seed: true,
      inputs: [],
      references: [],
      prompt_text: "fog",
    };
    const textToImage = makeBranch({ node_id: "7", label: "Forest shot", generation });
    vi.spyOn(api, "fetchComfyWorkflowPrompts").mockResolvedValue(
      makeResponse({
        branches: [
          makeBranch({ node_id: "8", label: "Upscaled reference", generation: null }),
          textToImage,
        ],
      }),
    );
    renderWithQueryClient(
      <ComfyWorkflowDialog
        mediaPath="/photos/scenery_00002_.png"
        mediaName="scenery_00002_.png"
        onClose={onClose}
        onGenerate={onGenerate}
      />,
    );

    await screen.findByRole("region", { name: "Settings of this output" });
    expect(
      screen.queryByRole("button", { name: "Generate with this workflow..." }),
    ).not.toBeInTheDocument();

    await pickOutput(user, /^Forest shot/);
    await user.click(screen.getByRole("button", { name: "Generate with this workflow..." }));

    expect(onClose).toHaveBeenCalledOnce();
    expect(onGenerate).toHaveBeenCalledWith({
      mediaPath: "/photos/scenery_00002_.png",
      mediaName: "scenery_00002_.png",
      nodeId: "7",
      generation,
      branch: textToImage,
    });
    expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(
      onGenerate.mock.invocationCallOrder[0],
    );
  });

  it("offers no Generate where nothing handles it", async () => {
    const generation = { accepts_prompt: false, accepts_seed: false, inputs: [], references: [] };
    renderDialog(makeResponse({ branches: [makeBranch({ generation })] }));

    await screen.findByRole("region", { name: "Settings of this output" });
    expect(
      screen.queryByRole("button", { name: "Generate with this workflow..." }),
    ).not.toBeInTheDocument();
  });

  it("copies each prompt as the workflow holds it, and says so", async () => {
    const user = userEvent.setup();
    const compact =
      '{"high_level_description":"A harbour.","style_description":{"color_palette":["#1E3A5F","#F2C14E"]}}';
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({
            prompts: [
              {
                role: "positive",
                text: compact,
                node_id: "3",
                node_title: "Positive Prompt",
                input_name: "positive",
              },
              {
                role: "negative",
                text: "blurry",
                node_id: "4",
                node_title: "Negative Prompt",
                input_name: "negative",
              },
            ],
          }),
        ],
      }),
    );

    const positive = await screen.findByRole("textbox", { name: "Prompt" });
    expect(positive).toHaveValue(
      [
        "{",
        '  "high_level_description": "A harbour.",',
        '  "style_description": {',
        '    "color_palette": ["#1E3A5F", "#F2C14E"]',
        "  }",
        "}",
      ].join("\n"),
    );
    expect(positive).toBeDisabled();
    expect(screen.getByText("blurry").tagName).toBe("P");

    await user.click(screen.getByRole("button", { name: "Copy prompt" }));
    expect(await navigator.clipboard.readText()).toBe(compact);
    expect(screen.getByRole("button", { name: "Copied!" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy negative prompt" }));
    expect(await navigator.clipboard.readText()).toBe("blurry");
  });

  it("switches the shown prompts when another output is picked", async () => {
    const user = userEvent.setup();
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({
            node_id: "8",
            label: "Harbour shot",
            prompts: [
              {
                role: "positive",
                text: "a harbour at night",
                node_id: "3",
                node_title: "Positive Prompt",
                input_name: "positive",
              },
            ],
          }),
          makeBranch({
            node_id: "7",
            label: "Forest shot",
            prompts: [
              {
                role: "positive",
                text: "a forest path in fog",
                node_id: "2",
                node_title: "Positive Prompt",
                input_name: "positive",
              },
            ],
          }),
        ],
      }),
    );

    // Without a filename match the first output is still shown, never an empty pane.
    expect(
      within(await screen.findByRole("region", { name: "Settings of this output" })).getByText(
        "a harbour at night",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Output: Harbour shot" })).toBeInTheDocument();

    await pickOutput(user, /^Forest shot/);

    const shown = within(screen.getByRole("region", { name: "Settings of this output" }));
    expect(shown.getByText("a forest path in fog")).toBeInTheDocument();
    expect(shown.queryByText("a harbour at night")).not.toBeInTheDocument();
  });

  it("says so when several outputs claim the filename", async () => {
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({ node_id: "8", matches_filename: true, filename_prefix: "shot" }),
          makeBranch({ node_id: "7", matches_filename: true, filename_prefix: "shot" }),
        ],
      }),
    );

    expect(
      await screen.findByText("The name matches, but so does another output's."),
    ).toBeInTheDocument();
  });

  it("shows a single output without a menu, and how far its name can be checked", async () => {
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({
            node_id: "7:12",
            class_type: "SwiftVRRestoreVideo",
            label: "Restored video",
            filename_prefix: null,
            filename: "renders/scene.mp4",
          }),
        ],
      }),
    );
    const output = within(await screen.findByRole("group", { name: "Output" }));
    expect(output.getByText("Restored video")).toBeInTheDocument();
    expect(
      output.getByText("The only output, though its name differs from the file's."),
    ).toBeInTheDocument();
    expect(output.queryByRole("button")).not.toBeInTheDocument();
    const saved = within(screen.getByRole("region", { name: "Output settings" }));
    expect(saved.getByText("7:12, SwiftVRRestoreVideo")).toBeInTheDocument();
    expect(saved.getByText("renders/scene.mp4")).toBeInTheDocument();
  });

  it("lists model files apart from settings and splits LoRA strengths off their names", async () => {
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({
            parameters: [
              { label: "Model", value: "base_model.safetensors" },
              { label: "Steps", value: "12" },
            ],
            loras: ["styles\\soft_light.safetensors (0.6)", "detail.safetensors"],
          }),
        ],
      }),
    );
    const section = within(await screen.findByRole("region", { name: "Settings" }));
    const files = section.getAllByRole("listitem");
    expect(files.map((row) => row.textContent)).toEqual([
      "Modelbase_model.safetensors",
      "LoRAsoft_light.safetensors0.6",
      "LoRAdetail.safetensors",
    ]);
    expect(section.getByText("Steps").nextSibling).toHaveTextContent("12");
    // The row names the file; hovering it adds the folder.
    fireEvent.mouseEnter(files[1].querySelector(".workflow-files__name")!.parentElement!);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("styles\\soft_light.safetensors");
  });

  it("shows a single-pass output's settings without pass headings", async () => {
    renderDialog(
      makeResponse({
        branches: [makeBranch({ parameters: [{ label: "Steps", value: "20" }] })],
      }),
    );
    expect(await screen.findByText("20")).toBeInTheDocument();
    expect(screen.queryByText(/^Pass \d/)).not.toBeInTheDocument();
    expect(screen.queryByText("Shared")).not.toBeInTheDocument();
  });

  it("groups settings by sampling pass and marks a switched-off pass as skipped", async () => {
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({
            node_id: "10",
            shared: [
              {
                passes: ["4", "7"],
                parameters: [{ label: "Model", value: "base_model.safetensors" }],
                loras: [],
              },
            ],
            stages: [
              {
                node_id: "4",
                label: "KSampler",
                group: "Text to Image",
                status: "ran",
                parameters: [{ label: "Steps", value: "30" }],
                loras: [],
              },
              {
                node_id: "7",
                label: "High-res pass",
                group: null,
                status: "switched_off",
                parameters: [{ label: "Steps", value: "6" }],
                loras: ["detail.safetensors (0.8)"],
              },
            ],
          }),
        ],
      }),
    );
    const shared = await screen.findByRole("region", { name: "Shared by passes 1, 2" });
    expect(within(shared).getByText("base_model.safetensors")).toBeInTheDocument();
    const base = screen.getByRole("region", { name: "Pass 1: KSampler" });
    expect(within(base).getByText("30")).toBeInTheDocument();
    expect(within(base).getByText("Text to Image")).toBeInTheDocument();
    expect(within(base).queryByText(/Skipped/)).not.toBeInTheDocument();
    const refine = screen.getByRole("region", { name: "Pass 2: High-res pass, skipped" });
    expect(within(refine).getByText("Skipped")).toBeInTheDocument();
    expect(within(refine).getByText("6")).toBeInTheDocument();
    expect(within(refine).getByText("detail.safetensors")).toBeInTheDocument();
    expect(within(base).queryByText("6")).not.toBeInTheDocument();
  });

  it("keeps the models of passes that sample with different ones apart", async () => {
    const pass = (node_id: string, label: string) => ({
      node_id,
      label,
      group: null,
      status: "ran" as const,
      parameters: [],
      loras: [],
    });
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({
            parameters: [{ label: "Frame rate", value: "16" }],
            shared: [
              {
                passes: ["1", "2"],
                parameters: [{ label: "Checkpoint", value: "still.safetensors" }],
                loras: [],
              },
              {
                passes: ["3", "4", "5"],
                parameters: [{ label: "VAE", value: "motion_vae.safetensors" }],
                loras: [],
              },
            ],
            stages: [
              pass("1", "KSampler"),
              pass("2", "FaceDetailer"),
              pass("3", "Sample High"),
              pass("4", "Sample Low"),
              pass("5", "Refine"),
            ],
          }),
        ],
      }),
    );

    const still = await screen.findByRole("region", { name: "Shared by passes 1, 2" });
    const motion = screen.getByRole("region", { name: "Shared by passes 3–5" });
    expect(within(still).getByText("still.safetensors")).toBeInTheDocument();
    expect(within(still).queryByText("motion_vae.safetensors")).not.toBeInTheDocument();
    expect(within(motion).getByText("motion_vae.safetensors")).toBeInTheDocument();
    const regions = screen
      .getAllByRole("region")
      .map((region) => region.getAttribute("aria-label"));
    expect(regions.indexOf("Shared by passes 3–5")).toBe(
      regions.indexOf("Pass 3: Sample High") - 1,
    );
    const output = screen.getByRole("region", { name: "Output settings" });
    expect(within(output).getByText("16")).toBeInTheDocument();
    expect(regions.at(-1)).toBe("Output settings");
  });
  it("numbers a single pass from the map and gives it the output's settings", async () => {
    const user = userEvent.setup();
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({
            parameters: [{ label: "Steps", value: "20" }],
            map: [
              {
                id: "4",
                kind: "pass",
                label: "KSampler",
                detail: [],
                status: "ran",
                feeds: ["7"],
                settings: [],
              },
              {
                id: "7",
                kind: "output",
                label: "Output",
                detail: [],
                status: "ran",
                feeds: [],
                settings: [],
              },
            ],
          }),
        ],
      }),
    );

    const map = await screen.findByRole("group", { name: "Workflow map" });
    await user.hover(within(map).getByRole("button", { name: "Pass 1: KSampler" }));

    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent(/Steps\s*20/);
  });

  it("shows a pass's settings when its box is picked, and lights both", async () => {
    const user = userEvent.setup();
    const scrolled: Element[] = [];
    // jsdom does not scroll, so it has no scrollIntoView to spy on.
    Element.prototype.scrollIntoView ??= () => {};
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({
            stages: [
              {
                node_id: "4",
                label: "KSampler",
                status: "ran",
                parameters: [{ label: "Steps", value: "30" }],
                loras: [],
              },
              {
                node_id: "6",
                label: "FaceDetailer",
                status: "bypassed",
                parameters: [{ label: "Steps", value: "8" }],
                loras: [],
              },
            ],
            map: [
              {
                id: "4",
                kind: "pass",
                label: "KSampler",
                detail: [],
                status: "ran",
                feeds: ["6", "7"],
                settings: [],
              },
              {
                id: "6",
                kind: "pass",
                label: "FaceDetailer",
                detail: [],
                status: "bypassed",
                feeds: ["7"],
                settings: [],
              },
              {
                id: "7",
                kind: "output",
                label: "Output",
                detail: [],
                status: "ran",
                feeds: [],
                settings: [],
              },
            ],
          }),
        ],
      }),
    );
    const map = await screen.findByRole("group", { name: "Workflow map" });
    await user.click(within(map).getByRole("button", { name: "Pass 2: FaceDetailer, bypassed" }));

    const section = screen.getByRole("region", { name: "Pass 2: FaceDetailer, bypassed" });
    expect(scrolled).toEqual([section]);
    expect(section).toHaveClass("workflow-part--at");
    // Pointing at another section lights its box instead.
    fireEvent.pointerOver(screen.getByRole("region", { name: "Pass 1: KSampler" }));
    expect(within(map).getByRole("button", { name: "Pass 1: KSampler" })).toHaveClass(
      "workflow-map__box--at",
    );
  });

  it("marks a bypassed pass and says when the workflow kept none of its settings", async () => {
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({
            stages: [
              {
                node_id: "4",
                label: "KSampler",
                status: "ran",
                parameters: [{ label: "Steps", value: "30" }],
                loras: [],
              },
              {
                node_id: "6",
                label: "FaceDetailer",
                status: "bypassed",
                parameters: [],
                loras: [],
              },
            ],
          }),
        ],
      }),
    );
    const detailer = await screen.findByRole("region", {
      name: "Pass 2: FaceDetailer, bypassed",
    });
    expect(within(detailer).getByText("Bypassed")).toBeInTheDocument();
    expect(
      within(detailer).getByText("The workflow does not record this bypassed node's settings."),
    ).toBeInTheDocument();
  });

  it("reports missing saved names without inventing filename evidence", async () => {
    renderDialog(
      makeResponse({ branches: [makeBranch({ filename_prefix: null, is_preview: true })] }),
    );
    expect(await screen.findByText("Not saved, only a preview")).toBeInTheDocument();
    expect(screen.getByText("A preview. ComfyUI did not save this one.")).toBeInTheDocument();
  });

  it("names the file beside its title", async () => {
    renderDialog(makeResponse({ branches: [makeBranch()] }));

    expect(await screen.findByText("scenery_00002_.png")).toBeInTheDocument();
  });

  it("reports a file that carries no workflow", async () => {
    renderDialog(makeResponse({ has_workflow: false }));

    expect(await screen.findByText(/carries no ComfyUI workflow/)).toBeInTheDocument();
  });

  it("says what about the file decided between same-named outputs", async () => {
    renderDialog(
      makeResponse({
        matched_node_id: "9",
        matched_by: ["size", "length"],
        branches: [
          makeBranch({ matches_filename: true }),
          makeBranch({ node_id: "9", label: "Upscale", matches_filename: true }),
        ],
      }),
    );

    expect(
      await screen.findByText("Name, size and length match, so this output likely made the file."),
    ).toBeInTheDocument();
  });

  it("does not call an output the file contradicts a match", async () => {
    const user = userEvent.setup();
    renderDialog(
      makeResponse({
        branches: [
          makeBranch({ matches_filename: true, mismatches: ["length"] }),
          makeBranch({
            node_id: "9",
            label: "Upscale",
            matches_filename: true,
            mismatches: ["aspect_ratio", "length"],
          }),
        ],
      }),
    );

    expect(
      await screen.findByText("The name matches, but the length differs from the file."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Output: Text to Image" }));
    expect(screen.getByRole("menuitemradio", { name: /^Upscale/ })).toHaveTextContent(
      "Name matches, aspect ratio and length differ, node 9",
    );
  });

  it("copies the workflow of the selected output for pasting into ComfyUI", async () => {
    const user = userEvent.setup();
    const workflow = '{"version": 0.4, "nodes": [], "extra": {}}';
    const fetchWorkflow = vi.spyOn(api, "fetchComfyEditorWorkflow").mockResolvedValue(workflow);
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    renderDialog(
      makeResponse({
        branches: [makeBranch(), makeBranch({ node_id: "9", label: "Upscale" })],
        has_editor_workflow: true,
      }),
    );

    await screen.findByRole("button", { name: "Copy workflow" });
    await pickOutput(user, /^Upscale/);
    await user.click(screen.getByRole("button", { name: "Copy workflow" }));

    expect(fetchWorkflow).toHaveBeenCalledWith(expect.stringMatching(/scenery_00002_\.png$/), "9");
    expect(writeText).toHaveBeenCalledWith(workflow);
    expect(await screen.findByRole("button", { name: "Copied!" })).toHaveClass("button--copied");
  });

  it("reports a workflow that could not be fetched as a failed copy", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "fetchComfyEditorWorkflow").mockRejectedValue(new Error("Not found"));
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    renderDialog(makeResponse({ branches: [makeBranch()], has_editor_workflow: true }));

    await user.click(await screen.findByRole("button", { name: "Copy workflow" }));

    expect(await screen.findByRole("button", { name: "Failed!" })).toHaveClass("button--error");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("offers no workflow copy when ComfyUI could not paste what the file carries", async () => {
    renderDialog(makeResponse({ branches: [makeBranch()] }));

    expect(await screen.findByText("File name prefix")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy workflow" })).not.toBeInTheDocument();
  });

  it("surfaces a failed read instead of an empty panel", async () => {
    vi.spyOn(api, "fetchComfyWorkflowPrompts").mockRejectedValue(new Error("Backend unreachable"));

    renderWithQueryClient(
      <ComfyWorkflowDialog
        mediaPath="C:\\Photos\\scenery_00002_.png"
        mediaName="scenery_00002_.png"
        onClose={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Backend unreachable/)).toBeInTheDocument();
    });
  });
});
