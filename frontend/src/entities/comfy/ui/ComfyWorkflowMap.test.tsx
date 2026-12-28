import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ComfyMapNode } from "@/shared/types";
import { ComfyWorkflowMap } from "./ComfyWorkflowMap";

const MAP: ComfyMapNode[] = [
  {
    id: "1",
    kind: "model",
    label: "landscape",
    detail: ["models/landscape.safetensors"],
    status: "ran",
    feeds: ["4"],
    settings: [],
  },
  {
    id: "prompt:3:negative",
    kind: "prompt",
    label: "blurry",
    detail: ["blurry"],
    status: "ran",
    feeds: ["4"],
    settings: [],
    role: "negative",
  },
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
  { id: "7", kind: "output", label: "Output", detail: [], status: "ran", feeds: [], settings: [] },
];
// Edges render in the order of each box's feeds, boxes in map order.
const EDGES = MAP.flatMap((node) => node.feeds.map((target) => `${node.id}>${target}`));
const NUMBERS = new Map([
  ["4", 1],
  ["6", 2],
]);

const SETTINGS = new Map([
  [
    "4",
    [
      { label: "Seed", value: "42" },
      { label: "Steps", value: "30" },
      { label: "Width", value: "1024" },
    ],
  ],
]);

function renderMap(props: Partial<Parameters<typeof ComfyWorkflowMap>[0]> = {}) {
  return render(
    <ComfyWorkflowMap
      map={MAP}
      passNumbers={NUMBERS}
      passSettings={SETTINGS}
      output="Text to Image"
      {...props}
    />,
  );
}

const box = (name: string | RegExp) =>
  screen.queryByRole("button", { name }) ?? screen.getByRole("img", { name });

describe("ComfyWorkflowMap", () => {
  it("picks a box by click or keyboard, and lets go of it the same way", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn<(id: string | null) => void>();
    const { rerender } = renderMap({ onChoose });

    await user.click(screen.getByRole("button", { name: "Pass 2: FaceDetailer, bypassed" }));
    screen.getByRole("button", { name: "Model: landscape" }).focus();
    await user.keyboard("{Enter}");
    expect(onChoose.mock.calls).toEqual([["6"], ["1"]]);

    rerender(
      <ComfyWorkflowMap
        map={MAP}
        passNumbers={NUMBERS}
        passSettings={SETTINGS}
        output="Text to Image"
        chosen="1"
        onChoose={onChoose}
      />,
    );
    const model = screen.getByRole("button", { name: "Model: landscape" });
    expect(model).toHaveAttribute("aria-pressed", "true");
    await user.click(model);
    expect(onChoose).toHaveBeenLastCalledWith(null);
  });

  it("only explains its boxes where nothing can be picked", () => {
    renderMap();

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getAllByRole("img").map((entry) => entry.getAttribute("aria-label"))).toEqual([
      "Model: landscape",
      "Negative prompt: blurry",
      "Pass 1: KSampler",
      "Pass 2: FaceDetailer, bypassed",
      "Output: Output",
    ]);
  });

  it("calls a reference by its slot and any other loaded file by its kind", () => {
    const start: ComfyMapNode = {
      id: "8",
      kind: "input",
      label: "dawn.png",
      detail: [],
      status: "ran",
      feeds: ["4"],
      settings: [],
      media: "image",
    };
    const reference: ComfyMapNode = {
      ...start,
      id: "9",
      label: "walk.mp4",
      media: "video",
      reference: "Video 1",
    };
    renderMap({ map: [start, reference, ...MAP] });

    expect(box("Start image: dawn.png")).toBeInTheDocument();
    expect(box("Video 1: walk.mp4")).toBeInTheDocument();
  });

  it("lights what belongs to the pointed box and dims the rest until the pointer leaves", () => {
    const { container } = renderMap();
    const map = screen.getByRole("group", { name: "Workflow map" });
    const wires = container.querySelectorAll(".workflow-map__wire");
    const lit = (from: string, to: string) =>
      wires[EDGES.indexOf(`${from}>${to}`)].classList.contains("workflow-map__wire--lit");

    fireEvent.pointerEnter(box("Pass 2: FaceDetailer, bypassed"));

    expect(map).toHaveClass("workflow-map--tracing");
    expect([lit("4", "6"), lit("6", "7"), lit("4", "7")]).toEqual([true, true, false]);
    expect(box("Pass 1: KSampler")).toHaveClass("workflow-map__box--lit");
    expect(box("Model: landscape")).not.toHaveClass("workflow-map__box--lit");
    fireEvent.pointerLeave(box("Pass 2: FaceDetailer, bypassed"));
    expect(map).not.toHaveClass("workflow-map--tracing");
  });

  it("draws a box that did not run, and the wires at it, as skipped", () => {
    const { container } = renderMap();

    expect(box("Pass 2: FaceDetailer, bypassed")).toHaveClass("workflow-map__box--skipped");
    expect(container.querySelectorAll(".workflow-map__wire--skipped")).toHaveLength(2);
  });

  it("shows a pass's leading settings in a tooltip", async () => {
    const user = userEvent.setup();
    renderMap();

    await user.hover(box("Pass 1: KSampler"));
    const tip = await screen.findByRole("tooltip");

    expect(within(tip).getByText("Steps").nextSibling).toHaveTextContent("30");
    expect(within(tip).getByText("Seed")).toBeInTheDocument();
    // Only the settings that say what a pass did; the rest are in its section.
    expect(within(tip).queryByText("Width")).not.toBeInTheDocument();
  });

  it("names a bypassed box's state and a model's full path in their tooltips", async () => {
    const user = userEvent.setup();
    renderMap();

    const detailer = box(/FaceDetailer/);
    const model = box("Model: landscape");
    await user.hover(detailer);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Bypassed in the workflow");
    await user.unhover(detailer);

    await user.hover(model);
    await waitFor(() =>
      expect(screen.getByRole("tooltip")).toHaveTextContent("models/landscape.safetensors"),
    );
  });

  it("shows a VAE's file in its tooltip", async () => {
    const user = userEvent.setup();
    render(
      <ComfyWorkflowMap
        map={[
          {
            id: "9",
            kind: "vae",
            label: "sharp",
            detail: ["vae/sharp.safetensors"],
            status: "ran",
            feeds: ["3"],
            settings: [],
          },
          {
            id: "2",
            kind: "pass",
            label: "KSampler",
            detail: [],
            status: "ran",
            feeds: ["3"],
            settings: [],
          },
          {
            id: "3",
            kind: "output",
            label: "Output",
            detail: [],
            status: "ran",
            feeds: [],
            settings: [],
          },
        ]}
        passNumbers={new Map([["2", 1]])}
        passSettings={new Map()}
        output="Text to Image"
      />,
    );

    await user.hover(box("VAE: sharp"));
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("vae/sharp.safetensors");
  });

  it("shows each of a CLIP loader's files in its tooltip", async () => {
    const user = userEvent.setup();
    render(
      <ComfyWorkflowMap
        map={[
          {
            id: "9",
            kind: "clip",
            label: "clip_l + t5xxl",
            detail: ["clip_l.safetensors", "t5/t5xxl.safetensors"],
            status: "ran",
            feeds: ["2"],
            settings: [],
          },
          {
            id: "2",
            kind: "pass",
            label: "KSampler",
            detail: [],
            status: "ran",
            feeds: ["3"],
            settings: [],
          },
          {
            id: "3",
            kind: "output",
            label: "Output",
            detail: [],
            status: "ran",
            feeds: [],
            settings: [],
          },
        ]}
        passNumbers={new Map([["2", 1]])}
        passSettings={new Map()}
        output="Text to Image"
      />,
    );

    await user.hover(box(/^CLIP: /));
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("clip_l.safetensors");
    expect(tip).toHaveTextContent("t5/t5xxl.safetensors");
  });

  it("lays the map out at the width of its column", () => {
    // The test setup gives every div a 1000px client width.
    renderMap();

    const wires = screen.getByRole("group", { name: "Workflow map" }).querySelector("svg");
    expect(wires).toHaveAttribute("width", "1000");
  });

  it("shows the file itself in the output box when it is given", () => {
    const { container } = renderMap({ picture: "/thumb.webp" });

    expect(container.querySelector(".workflow-map__box--output img")).toHaveAttribute(
      "src",
      "/thumb.webp",
    );
  });

  it("keeps a file name's end visible when its label has to be cut", () => {
    render(
      <ComfyWorkflowMap
        map={[
          {
            id: "1",
            kind: "model",
            label: "smoothMixWan2214BI2V_i2vV20High",
            detail: [],
            status: "ran",
            feeds: ["2"],
            settings: [],
          },
          {
            id: "2",
            kind: "pass",
            label: "KSampler",
            detail: [],
            status: "ran",
            feeds: ["3"],
            settings: [],
          },
          {
            id: "3",
            kind: "output",
            label: "Output",
            detail: [],
            status: "ran",
            feeds: [],
            settings: [],
          },
        ]}
        passNumbers={new Map([["2", 1]])}
        passSettings={new Map()}
        output="Text to Image"
      />,
    );

    expect(screen.getByText("0High")).toHaveClass("workflow-map__label-tail");
  });

  it("names a loaded input by its media and file", async () => {
    const user = userEvent.setup();
    render(
      <ComfyWorkflowMap
        map={[
          {
            id: "11",
            kind: "input",
            label: "voice",
            detail: ["clips/voice.wav"],
            status: "ran",
            feeds: ["8"],
            settings: [],
            media: "audio",
          },
          {
            id: "8",
            kind: "pass",
            label: "KSampler",
            detail: [],
            status: "ran",
            feeds: ["10"],
            settings: [],
          },
          {
            id: "10",
            kind: "output",
            label: "Output",
            detail: [],
            status: "ran",
            feeds: [],
            settings: [],
          },
        ]}
        passNumbers={new Map([["8", 1]])}
        passSettings={new Map()}
        output="Image to Video"
      />,
    );

    await user.hover(box("Audio: voice"));
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("clips/voice.wav");
  });
  it("shows a Spectrum node's variant and settings, and marks one switched off", async () => {
    const user = userEvent.setup();
    const spectrum = (id: string, status: ComfyMapNode["status"]): ComfyMapNode => ({
      id,
      kind: "spectrum",
      label: "Spectrum",
      detail: ["Spectrum Apply MiniMax H3"],
      status,
      feeds: ["2"],
      settings: [
        { label: "Blend", value: "0.5" },
        { label: "Window", value: "2.0" },
      ],
    });
    const { container } = render(
      <ComfyWorkflowMap
        map={[
          spectrum("1", "disabled"),
          {
            id: "2",
            kind: "pass",
            label: "KSampler",
            detail: [],
            status: "ran",
            feeds: ["3"],
            settings: [],
          },
          {
            id: "3",
            kind: "output",
            label: "Output",
            detail: [],
            status: "ran",
            feeds: [],
            settings: [],
          },
        ]}
        passNumbers={new Map([["2", 1]])}
        passSettings={new Map()}
        output="Image to Video"
      />,
    );

    const node = box("Spectrum: Spectrum, off");
    expect(node).toHaveClass("workflow-map__box--skipped");
    expect(container.querySelector(".workflow-map__wire")).toHaveClass(
      "workflow-map__wire--skipped",
    );
    await user.hover(node);
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("Spectrum Apply MiniMax H3");
    expect(within(tip).getByText("Switched off in its own settings")).toBeInTheDocument();
    expect(within(tip).getByText("Blend").nextSibling).toHaveTextContent("0.5");
    expect(within(tip).getByText("Window").nextSibling).toHaveTextContent("2.0");
  });
});
