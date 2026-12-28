import { useState, type ComponentProps } from "react";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installMockBackend } from "@/test/mockBackend";
import { stubPreviewEngine } from "@/test/previewEngine";
import { renderWithProviders } from "@/test/renderWithProviders";
import { makeClip, makeProject, makeSource } from "@/test/videoProject";
import type { ClipTab } from "@/workspaces/timeline/lib/clipTabs";
import type { Clip, Project } from "@/workspaces/timeline/lib/timeline";
import { ClipInspector, type InspectorActions } from "./ClipInspector";

const video = makeClip("shot", "v1", 0, 2, { kind: "video", source_id: "film", link_id: "pair" });
const sound = makeClip("sound", "a1", 0, 2, { kind: "audio", source_id: "film", link_id: "pair" });
const after = makeClip("after", "v1", 2, 2);

function projectWith(clips: Clip[], patch: Partial<Project> = {}): Project {
  return makeProject({
    sources: [makeSource("still", "still.png", "image"), makeSource("film", "film.mp4", "video")],
    clips,
    ...patch,
  });
}

type InspectorProps = ComponentProps<typeof ClipInspector>;

function makeActions(): InspectorActions {
  return {
    edit: vi.fn<InspectorActions["edit"]>(),
    editEach: vi.fn<InspectorActions["editEach"]>(),
    setEachLength: vi.fn<InspectorActions["setEachLength"]>(),
    editTrack: vi.fn<InspectorActions["editTrack"]>(),
    editMix: vi.fn<InspectorActions["editMix"]>(),
    editMarkers: vi.fn<InspectorActions["editMarkers"]>(),
    setStart: vi.fn<InspectorActions["setStart"]>(),
    setSourceIn: vi.fn<InspectorActions["setSourceIn"]>(),
    setLength: vi.fn<InspectorActions["setLength"]>(),
    setSpeed: vi.fn<InspectorActions["setSpeed"]>(),
    addDissolve: vi.fn<InspectorActions["addDissolve"]>(),
    setDissolveLength: vi.fn<InspectorActions["setDissolveLength"]>(),
    removeDissolve: vi.fn<InspectorActions["removeDissolve"]>(),
    link: vi.fn<InspectorActions["link"]>(),
    unlink: vi.fn<InspectorActions["unlink"]>(),
    remove: vi.fn<InspectorActions["remove"]>(),
    pasteSettings: null,
    auto: vi.fn<InspectorActions["auto"]>(),
    openSettings: vi.fn<InspectorActions["openSettings"]>(),
    openFiles: vi.fn<InspectorActions["openFiles"]>(),
  };
}

/** Holds the tab as the editor does, so choosing one shows. */
function Harness({ clipTab: first, ...props }: InspectorProps) {
  const [clipTab, setClipTab] = useState<ClipTab>(first);
  return <ClipInspector {...props} clipTab={clipTab} onClipTab={setClipTab} />;
}

function renderInspector({
  time = 0,
  tab = "clip",
  ...overrides
}: Partial<InspectorProps> & { time?: number; tab?: ClipTab } = {}) {
  const actions = makeActions();
  const onSeek = vi.fn<(time: number) => void>();
  const view = renderWithProviders(
    <Harness
      engine={stubPreviewEngine({ time })}
      project={projectWith([video, sound])}
      sources={new Map()}
      selection={[]}
      transitionId={null}
      clipTab={tab}
      onClipTab={vi.fn<(tab: ClipTab) => void>()}
      projectTab="mix"
      onProjectTab={vi.fn<InspectorProps["onProjectTab"]>()}
      cropping={false}
      onCropping={vi.fn<(on: boolean) => void>()}
      onSeek={onSeek}
      autoPending={false}
      preparingSound={new Set<string>()}
      textRef={{ current: null }}
      actions={actions}
      {...overrides}
    />,
  );
  return { ...actions, onSeek, unmount: view.unmount };
}

const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name}`) });

describe("ClipInspector", () => {
  beforeEach(() => {
    installMockBackend();
    window.localStorage.clear();
  });

  it("keys a property at the playhead and then edits that keyframe", () => {
    const still = makeClip("still-clip", "v1", 1, 4);
    const first = renderInspector({
      project: projectWith([still]),
      selection: [still],
      time: 2,
      tab: "frame",
    });

    fireEvent.click(screen.getByRole("button", { name: "Add a keyframe for Scale" }));
    const added = vi.mocked(first.edit).mock.calls[0][0];
    expect(added.keyframes?.scale).toEqual([{ time: 1, value: 1, easing: "linear" }]);
    first.unmount();

    const keyed = { ...still, keyframes: added.keyframes ?? still.keyframes };
    const second = renderInspector({
      project: projectWith([keyed]),
      selection: [keyed],
      time: 4,
      tab: "frame",
    });
    fireEvent.change(screen.getByLabelText("Scale"), { target: { value: "2" } });
    expect(vi.mocked(second.edit).mock.calls[0][0].keyframes?.scale).toEqual([
      { time: 1, value: 1, easing: "linear" },
      { time: 3, value: 2, easing: "linear" },
    ]);
    // The playhead sits on no keyframe, so there is nothing to shape; the bar steps back to one.
    expect(screen.queryByLabelText("From this keyframe to the next")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous keyframe" }));
    expect(second.onSeek).toHaveBeenCalledWith(2);
  });

  it("shapes the way on from every keyframe under the playhead", async () => {
    const user = userEvent.setup();
    const key = { time: 1, value: 1, easing: "linear" as const };
    const still = makeClip("still-clip", "v1", 1, 4);
    const keyed = {
      ...still,
      keyframes: { ...still.keyframes, scale: [key], opacity: [key], x: [{ ...key, time: 2 }] },
    };
    const { edit } = renderInspector({
      project: projectWith([keyed]),
      selection: [keyed],
      time: 2,
    });

    await user.selectOptions(
      screen.getByLabelText("From this keyframe to the next"),
      "ease_in_out",
    );

    const keyframes = vi.mocked(edit).mock.lastCall?.[0].keyframes;
    expect(keyframes?.scale[0].easing).toBe("ease_in_out");
    expect(keyframes?.opacity[0].easing).toBe("ease_in_out");
    expect(keyframes?.x[0].easing).toBe("linear");
  });

  it("leads back to a clip the monitor does not show", async () => {
    const user = userEvent.setup();
    const { onSeek } = renderInspector({
      project: projectWith([video, after]),
      selection: [after],
      time: 0.5,
    });

    await user.click(screen.getByRole("button", { name: "Go to clip" }));

    expect(onSeek).toHaveBeenCalledWith(2);
  });

  it("keeps the tab from clip to clip while the next one has it, and marks changed tabs", () => {
    const faded = { ...after, fade_in: 0.5 };
    const first = renderInspector({ selection: [faded], tab: "color" });
    expect(tab("Color")).toHaveAttribute("aria-selected", "true");
    expect(tab("Clip")).toHaveAccessibleName("Clip, changed");
    expect(tab("Frame")).toHaveAccessibleName("Frame");
    first.unmount();

    renderInspector({ selection: [sound], tab: "color" });
    expect(screen.queryByRole("tab", { name: /^Color/ })).not.toBeInTheDocument();
    expect(tab("Clip")).toHaveAttribute("aria-selected", "true");
  });

  it("applies a typed value on the slider's scale and grid, and puts back what it can't read", async () => {
    const user = userEvent.setup();
    const { edit } = renderInspector({ selection: [video], tab: "frame" });
    const scale = screen.getByRole("textbox", { name: "Scale value" });
    expect(scale).toHaveValue("100%");

    await user.clear(scale);
    await user.type(scale, "150{Enter}");
    expect(edit).toHaveBeenLastCalledWith(
      { transform: expect.objectContaining({ scale: 1.5 }) },
      true,
    );
    await user.clear(scale);
    await user.type(scale, "900%{Enter}");
    expect(edit).toHaveBeenLastCalledWith(
      { transform: expect.objectContaining({ scale: 4 }) },
      true,
    );

    vi.mocked(edit).mockClear();
    await user.clear(scale);
    await user.type(scale, "big{Enter}");
    expect(scale).toHaveAttribute("aria-invalid", "true");
    // Escape puts back the clip's own value, which these props never moved.
    await user.keyboard("{Escape}");
    expect(scale).toHaveValue("100%");
    expect(scale).not.toHaveAttribute("aria-invalid");
    expect(edit).not.toHaveBeenCalled();

    // The arrow keys step it, ten steps at a time with Shift.
    await user.click(screen.getByRole("textbox", { name: "Rotation value" }));
    await user.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(edit).toHaveBeenLastCalledWith(
      { transform: expect.objectContaining({ rotation: 10 }) },
      true,
    );
  });

  it("offers a reset only on a slider that moved from rest", async () => {
    const user = userEvent.setup();
    const { unmount } = renderInspector({ selection: [video], tab: "frame" });
    expect(screen.queryByRole("button", { name: "Reset Scale" })).not.toBeInTheDocument();
    unmount();

    const scaled = { ...video, transform: { ...video.transform, scale: 2 } };
    const { edit } = renderInspector({
      project: projectWith([scaled]),
      selection: [scaled],
      tab: "frame",
    });
    await user.click(screen.getByRole("button", { name: "Reset Scale" }));
    expect(edit).toHaveBeenLastCalledWith(
      { transform: expect.objectContaining({ scale: 1 }) },
      true,
    );
  });

  it("shows a setting the selected clips don't share as mixed, under its plain name", () => {
    const faded = { ...after, fade_in: 0.5 };
    renderInspector({ project: projectWith([video, faded]), selection: [video, faded] });

    expect(screen.getByRole("slider", { name: "Fade in" })).toHaveAttribute(
      "aria-valuetext",
      "Mixed",
    );
    const field = screen.getByRole("textbox", { name: "Fade in value" });
    expect(field).toHaveValue("");
    expect(field).toHaveAttribute("placeholder", "Mixed");
  });

  it("deletes the one selected clip from its header", async () => {
    const user = userEvent.setup();
    const { remove } = renderInspector({ selection: [video] });
    await user.click(screen.getByRole("button", { name: "Delete clip" }));
    expect(remove).toHaveBeenCalled();
  });

  it("sets track levels, speech and the master in the mix while nothing is selected", () => {
    const { editTrack, editMix } = renderInspector();

    fireEvent.click(screen.getByRole("button", { name: "A1 is speech" }));
    expect(editTrack).toHaveBeenCalledWith("a1", { speech: true }, true);
    fireEvent.change(screen.getByLabelText("A2 level"), { target: { value: "0.5" } });
    expect(editTrack).toHaveBeenCalledWith("a2", { gain: 0.5 }, false);
    fireEvent.change(screen.getByLabelText("Master level"), { target: { value: "1.5" } });
    expect(editMix).toHaveBeenCalledWith({ master_gain: 1.5 }, false);
  });

  it("sums up the project while nothing is selected", async () => {
    const user = userEvent.setup();
    const { openSettings } = renderInspector();

    expect(screen.getByText("640 × 360, 30 fps, 2 clips")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Project settings" }));
    expect(openSettings).toHaveBeenCalled();
  });

  it("links one picture with its sound and deletes several clips at once", async () => {
    const user = userEvent.setup();
    const unlinked = [
      { ...video, link_id: null },
      { ...sound, link_id: null },
    ];
    const { link, remove } = renderInspector({ selection: unlinked });

    expect(screen.getByText("1 picture, 1 sound")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Link picture and sound" }));
    await user.click(screen.getByRole("button", { name: /Delete clips/ }));

    expect(link).toHaveBeenCalled();
    expect(remove).toHaveBeenCalled();
  });

  it("changes a dissolve's length while dragging and records it on release", async () => {
    const user = userEvent.setup();
    const project = projectWith([makeClip("one", "v1", 0, 2), makeClip("two", "v1", 1.5, 2)], {
      transitions: [{ id: "mix", from_clip_id: "one", to_clip_id: "two" }],
    });
    const { setDissolveLength, removeDissolve } = renderInspector({
      project,
      transitionId: "mix",
    });
    const slider = screen.getByRole("slider", { name: "Dissolve length" });

    fireEvent.change(slider, { target: { value: "1" } });
    fireEvent.pointerUp(slider);
    await user.click(screen.getByRole("button", { name: /Remove dissolve/ }));

    expect(setDissolveLength).toHaveBeenNthCalledWith(1, "mix", 1, false);
    expect(setDissolveLength).toHaveBeenNthCalledWith(2, "mix", expect.any(Number), true);
    expect(removeDissolve).toHaveBeenCalledWith("mix");
  });

  it("shows a fitted speed as it is, and keeps a typed one to what the preview plays", async () => {
    const user = userEvent.setup();
    const { setSpeed } = renderInspector({ selection: [{ ...video, speed: 1.3666 }] });
    const speed = screen.getByRole("textbox", { name: "Speed" });
    expect(speed).toHaveValue("1.37");

    await user.clear(speed);
    await user.type(speed, "1.15x{Enter}");
    expect(setSpeed).toHaveBeenLastCalledWith(1.15, true);

    await user.clear(speed);
    await user.type(speed, "9{Enter}");
    expect(setSpeed).toHaveBeenLastCalledWith(4, true);

    await user.clear(speed);
    await user.type(speed, "0.1{Enter}");
    expect(setSpeed).toHaveBeenLastCalledWith(0.25, true);
  });

  it("sets a video's speed, fit and transform and unlinks its sound", async () => {
    const user = userEvent.setup();
    const { setSpeed, edit, unlink } = renderInspector({ selection: [video] });

    const speed = screen.getByRole("textbox", { name: "Speed" });
    await user.clear(speed);
    await user.type(speed, "2{Enter}");
    await user.click(screen.getByRole("radio", { name: "1.5×" }));
    await user.click(screen.getByRole("button", { name: "Unlink" }));

    await user.click(tab("Frame"));
    await user.click(screen.getByRole("radio", { name: "Fill" }));
    fireEvent.change(screen.getByRole("slider", { name: "Rotation" }), {
      target: { value: "45" },
    });

    expect(setSpeed).toHaveBeenCalledWith(2, true);
    expect(setSpeed).toHaveBeenLastCalledWith(1.5, true);
    expect(unlink).toHaveBeenCalled();
    expect(edit).toHaveBeenCalledWith({ fit: "fill" }, true);
    expect(edit).toHaveBeenCalledWith(
      { transform: expect.objectContaining({ rotation: 45 }) },
      false,
    );
  });

  it("puts a moved and cropped picture back at once", async () => {
    const user = userEvent.setup();
    const moved = {
      ...video,
      transform: { ...video.transform, x: 0.2, rotation: 45 },
      crop: { x: 0.1, y: 0, width: 0.9, height: 1 },
    };
    const { edit } = renderInspector({ selection: [moved], tab: "frame" });

    await user.click(screen.getByRole("button", { name: "Reset place and crop" }));

    expect(edit).toHaveBeenLastCalledWith(
      {
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        crop: null,
        keyframes: video.keyframes,
      },
      true,
    );
  });

  it("offers a dissolve only to a clip that touches this one", async () => {
    const user = userEvent.setup();
    const { unmount } = renderInspector({ selection: [video] });
    expect(screen.getByRole("radio", { name: "Dissolve" })).toBeDisabled();
    expect(screen.getByText("No clip follows on this track.")).toBeInTheDocument();
    unmount();

    const apart = renderInspector({
      project: projectWith([video, sound, { ...after, start: 3 }]),
      selection: [video],
    });
    expect(screen.getByText(/Close the gap first/)).toBeInTheDocument();
    apart.unmount();

    const { addDissolve } = renderInspector({
      project: projectWith([video, sound, after]),
      selection: [video],
    });
    await user.click(screen.getByRole("radio", { name: "Dissolve" }));
    expect(addDissolve).toHaveBeenCalled();
  });

  it("turns a dissolve back into a cut from the clip before it", async () => {
    const user = userEvent.setup();
    const one = makeClip("one", "v1", 0, 2);
    const { removeDissolve } = renderInspector({
      project: projectWith([one, makeClip("two", "v1", 1.5, 2)], {
        transitions: [{ id: "mix", from_clip_id: "one", to_clip_id: "two" }],
      }),
      selection: [one],
    });
    expect(screen.getByRole("slider", { name: "Dissolve length" })).toHaveValue("0.5");

    await user.click(screen.getByRole("radio", { name: "Cut" }));

    expect(removeDissolve).toHaveBeenCalledWith("mix");
  });

  it("keeps each fade's scale fixed and never lets one fade push the other", () => {
    const fadeIn = () => screen.getByRole("slider", { name: "Fade in" });
    const fadeOut = () => screen.getByRole("slider", { name: "Fade out" });
    for (const fade_out of [0.5, 1.2]) {
      const faded = { ...after, fade_in: 0.5, fade_out };
      const { unmount } = renderInspector({
        project: projectWith([video, sound, faded]),
        selection: [faded],
      });
      // The other fade's length must not rescale this slider, or its thumb jumps.
      expect(fadeIn()).toHaveAttribute("max", "2");
      expect(fadeOut()).toHaveAttribute("max", "2");
      unmount();
    }

    const faded = { ...after, fade_in: 0.5, fade_out: 1.2 };
    const { edit } = renderInspector({
      project: projectWith([video, sound, faded]),
      selection: [faded],
    });
    // Dragged into the fade out, the fade in stops where it begins.
    fireEvent.change(fadeIn(), { target: { value: "1.5" } });
    expect(edit).toHaveBeenLastCalledWith({ fade_in: 0.8 }, false);
  });

  it("types a still's duration and gives sound a volume instead of a picture", async () => {
    const user = userEvent.setup();
    const { setLength, unmount } = renderInspector({ selection: [after] });

    const field = screen.getByRole("textbox", { name: "Length" });
    await user.clear(field);
    await user.type(field, "3s{Enter}");
    expect(setLength).toHaveBeenCalledWith(3, true);
    unmount();

    const { edit } = renderInspector({ selection: [sound] });
    fireEvent.change(screen.getByRole("slider", { name: "Clip volume" }), {
      target: { value: "1.5" },
    });
    expect(edit).toHaveBeenCalledWith({ gain: 1.5 }, false);
    expect(screen.queryByRole("tab", { name: "Color" })).not.toBeInTheDocument();
  });

  it("keys a sound clip's EQ band at the playhead and steps between its keyframes", () => {
    const bassy = { ...sound, audio_effects: { ...sound.audio_effects, bass: 3 } };
    const first = renderInspector({
      project: projectWith([bassy]),
      selection: [bassy],
      time: 0.5,
      tab: "sound",
    });

    fireEvent.click(screen.getByRole("button", { name: "Add a keyframe for Bass" }));
    const added = vi.mocked(first.edit).mock.calls[0][0];
    expect(added.keyframes?.bass).toEqual([{ time: 0.5, value: 3, easing: "linear" }]);
    first.unmount();

    const keyed = { ...bassy, keyframes: added.keyframes ?? bassy.keyframes };
    const second = renderInspector({
      project: projectWith([keyed]),
      selection: [keyed],
      time: 1.5,
      tab: "sound",
    });
    fireEvent.change(screen.getByRole("slider", { name: "Bass" }), { target: { value: "-6" } });
    expect(vi.mocked(second.edit).mock.calls[0][0].keyframes?.bass).toEqual([
      { time: 0.5, value: 3, easing: "linear" },
      { time: 1.5, value: -6, easing: "linear" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Previous keyframe" }));
    expect(second.onSeek).toHaveBeenCalledWith(0.5);
  });

  it("shapes a sound clip's EQ and noise reduction in its Sound tab", () => {
    const { edit } = renderInspector({ selection: [sound], tab: "sound" });

    fireEvent.change(screen.getByRole("slider", { name: "Mid" }), { target: { value: "-4" } });
    expect(edit).toHaveBeenLastCalledWith(
      { audio_effects: { ...sound.audio_effects, mid: -4 } },
      false,
    );
    // A cut below its range is off, and a high cut at the top stops cutting.
    fireEvent.change(screen.getByRole("slider", { name: "Low cut" }), { target: { value: "10" } });
    expect(edit).toHaveBeenLastCalledWith(
      { audio_effects: { ...sound.audio_effects, low_cut: 0 } },
      false,
    );
    fireEvent.change(screen.getByRole("slider", { name: "Noise reduction" }), {
      target: { value: "0.4" },
    });
    expect(edit).toHaveBeenLastCalledWith(
      { audio_effects: { ...sound.audio_effects, noise_reduction: 0.4 } },
      false,
    );
    expect(screen.queryByText("Preparing noise reduction...")).not.toBeInTheDocument();
  });

  it("says when a sound clip still plays its source while its proxy renders", () => {
    renderInspector({ selection: [sound], tab: "sound", preparingSound: new Set([sound.id]) });
    expect(screen.getByText("Preparing noise reduction...")).toBeInTheDocument();
  });

  it("crops each edge on its own and stops an edge short of the opposite one", async () => {
    const user = userEvent.setup();
    // 20% off the left and 30% off the right.
    const cropped = { ...after, crop: { x: 0.2, y: 0, width: 0.5, height: 1 } };
    const { edit } = renderInspector({
      project: projectWith([cropped]),
      selection: [cropped],
      tab: "frame",
    });
    const right = screen.getByRole("textbox", { name: "Crop right" });
    expect(right).toHaveValue("30.0");

    // The left edge stays where it is while the right one moves out.
    await user.clear(right);
    await user.type(right, "10{Enter}");
    expect(edit).toHaveBeenLastCalledWith({ crop: { x: 0.2, y: 0, width: 0.7, height: 1 } }, true);
    const left = screen.getByRole("textbox", { name: "Crop left" });
    await user.clear(left);
    await user.type(left, "90{Enter}");
    expect(edit).toHaveBeenLastCalledWith(
      { crop: { x: 0.65, y: 0, width: 0.05, height: 1 } },
      true,
    );
  });

  it("hands the crop to the monitor and back", async () => {
    const user = userEvent.setup();
    const onCropping = vi.fn<(on: boolean) => void>();
    const { unmount } = renderInspector({ selection: [after], tab: "frame", onCropping });
    await user.click(screen.getByRole("button", { name: "On the picture" }));
    expect(onCropping).toHaveBeenCalledWith(true);
    unmount();

    renderInspector({ selection: [after], tab: "frame", onCropping, cropping: true });
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onCropping).toHaveBeenLastCalledWith(false);
  });

  it("grades a clip, and resets one group of settings or all of them", async () => {
    const user = userEvent.setup();
    const graded = { ...after, adjust: { ...after.adjust, contrast: 0.2, saturation: 0.3 } };
    const { edit } = renderInspector({
      project: projectWith([graded]),
      selection: [graded],
      tab: "color",
    });
    fireEvent.change(screen.getByRole("slider", { name: "Warmth" }), { target: { value: "0.1" } });
    expect(vi.mocked(edit).mock.lastCall?.[0].adjust?.warmth).toBe(0.1);

    expect(screen.getByRole("button", { name: "Reset detail" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Reset light" }));
    const adjust = vi.mocked(edit).mock.lastCall?.[0].adjust;
    expect(adjust?.contrast).toBe(0);
    expect(adjust?.saturation).toBe(0.3);

    await user.click(screen.getByRole("button", { name: "Reset all color" }));
    expect(vi.mocked(edit).mock.lastCall).toEqual([
      { adjust: after.adjust, auto_adjust: null },
      true,
    ]);
  });

  it("opens a title on its text, and edits its alignment, colors and opacity", async () => {
    const user = userEvent.setup();
    const title = makeClip("words", "v2", 0, 3, {
      kind: "title",
      source_id: null,
      title: {
        text: "Hello",
        size: 0.08,
        color: "#ffffff",
        align: "center",
        x: 0.5,
        y: 0.5,
        outline: 0.04,
        outline_color: "#000000",
      },
    });
    const { edit } = renderInspector({
      project: projectWith([title]),
      selection: [title],
      // Titles have no Color tab, so theirs is the first one.
      tab: "color",
    });

    fireEvent.change(screen.getByRole("textbox", { name: "Text" }), {
      target: { value: "Bye" },
    });
    expect(edit).toHaveBeenLastCalledWith(
      { title: expect.objectContaining({ text: "Bye" }) },
      false,
    );
    await user.click(screen.getByRole("radio", { name: "Left" }));
    expect(edit).toHaveBeenLastCalledWith(
      { title: expect.objectContaining({ align: "left" }) },
      true,
    );
    fireEvent.change(screen.getByLabelText("Outline color"), { target: { value: "#ff0000" } });
    expect(edit).toHaveBeenLastCalledWith(
      { title: expect.objectContaining({ outline_color: "#ff0000" }) },
      true,
    );
    await user.click(tab("Frame"));
    fireEvent.change(screen.getByRole("slider", { name: "Opacity" }), {
      target: { value: "0.5" },
    });
    expect(edit).toHaveBeenLastCalledWith(
      { transform: expect.objectContaining({ opacity: 0.5 }) },
      false,
    );
  });

  it("shows the wand busy while it reads, and its amount once it has", () => {
    const { unmount } = renderInspector({ selection: [after], autoPending: true, tab: "color" });
    expect(screen.getByRole("button", { name: /Reading frames/ })).toBeDisabled();
    unmount();

    const suggestion = { ...after.adjust, exposure: 0.4 };
    const tuned = {
      ...after,
      adjust: { ...after.adjust, exposure: 0.4 },
      auto_adjust: { amount: 0.5, suggestion, base: after.adjust },
    };
    const { edit } = renderInspector({ selection: [tuned], tab: "color" });
    fireEvent.change(screen.getByRole("slider", { name: "Auto amount" }), {
      target: { value: "1" },
    });

    expect(vi.mocked(edit).mock.lastCall?.[0].adjust?.exposure).toBeCloseTo(0.8);
    expect(vi.mocked(edit).mock.lastCall?.[0].auto_adjust?.amount).toBe(1);
  });

  it("chooses a look from its pictures, sets its strength and keeps that for the next", async () => {
    const user = userEvent.setup();
    const first = renderInspector({ selection: [after], tab: "effects" });
    expect(screen.queryByRole("slider", { name: "Look strength" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Blue hour" }));
    expect(first.edit).toHaveBeenLastCalledWith(
      { effect: { preset: "blue_hour", strength: 1 } },
      true,
    );
    first.unmount();

    const styled = { ...after, effect: { preset: "blue_hour" as const, strength: 0.6 } };
    const { edit } = renderInspector({ selection: [styled], tab: "effects" });
    fireEvent.change(screen.getByRole("slider", { name: "Look strength" }), {
      target: { value: "0.4" },
    });
    expect(edit).toHaveBeenLastCalledWith(
      { effect: { preset: "blue_hour", strength: 0.4 } },
      false,
    );
    await user.click(screen.getByRole("button", { name: "Cinema" }));
    expect(edit).toHaveBeenLastCalledWith({ effect: { preset: "cinema", strength: 0.6 } }, true);
    await user.click(screen.getByRole("button", { name: "None" }));
    expect(edit).toHaveBeenLastCalledWith({ effect: null }, true);
  });

  it("shows several clips the tabs they fit, and changes only the clips a setting fits", async () => {
    const user = userEvent.setup();
    const { editEach } = renderInspector({ selection: [video, sound] });
    expect(screen.getAllByRole("tab").map((item) => item.textContent)).toEqual([
      "Clip",
      "Frame",
      "Color",
      "Sound",
    ]);

    await user.click(tab("Sound"));
    fireEvent.change(screen.getByRole("slider", { name: "Volume of the clips" }), {
      target: { value: "0.5" },
    });
    const [patch, final] = vi.mocked(editEach).mock.lastCall ?? [];
    expect(patch?.(sound)).toEqual({ gain: 0.5 });
    expect(patch?.(video)).toBeNull();
    expect(final).toBe(false);
  });

  it("says a clip's file is missing where its settings are", async () => {
    const user = userEvent.setup();
    const { openFiles } = renderInspector({
      selection: [video],
      sources: new Map([["film", { path: "/media/film.mp4", version: "1", missing: true }]]),
    });

    await user.click(screen.getByRole("button", { name: "Find it" }));

    expect(openFiles).toHaveBeenCalled();
  });
});
