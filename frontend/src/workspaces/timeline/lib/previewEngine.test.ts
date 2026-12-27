import { RESTING_EFFECTS } from "@/shared/lib/audioEffects";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { makeClip, makeProject, makeSource } from "@/test/videoProject";
import { AdjustRenderer } from "@/features/gallery/lib/adjustRenderer";
import { MEDIA_STALL_MS, problemFromError } from "@/shared/lib/mediaProblems";
import { titleImageUrl } from "@/features/videoEditor/api/videoProjects";
import { peakOf, PreviewEngine, SCRUB_GRAIN_MS, type SourceLocation } from "./previewEngine";
import { type Project } from "./timeline";
import { ADJUST_PREVIEW_LUT_SIZE } from "@/shared/constants";
import { buildAdjustLut, RESTING_ADJUST } from "@/features/gallery/lib/colorAdjust";

function project(duration: number): Project {
  return {
    format_version: 1,
    id: "p",
    name: "Edit",
    revision: 0,
    created_at: "",
    updated_at: "",
    width: 64,
    height: 48,
    frame_rate: 30,
    background: "#000000",
    initial_source_id: null,
    sources: [],
    tracks: [
      {
        id: "v1",
        kind: "video",
        name: "V1",
        locked: false,
        hidden: false,
        muted: false,
        solo: false,
        gain: 1,
        speech: false,
        sync_lock: true,
        collapsed: false,
      },
    ],
    clips: [
      {
        id: "c",
        track_id: "v1",
        kind: "image",
        source_id: null,
        start: 0,
        duration,
        source_in: 0,
        speed: 1,
        link_id: null,
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
        crop: null,
        fit: "fit",
        adjust: { ...RESTING_ADJUST },
        gain: 1,
        fade_in: 0,
        fade_out: 0,
        fade_curve: "equal_power",
        audio_effects: { ...RESTING_EFFECTS },
        title: null,
        keyframes: {
          x: [],
          y: [],
          scale: [],
          rotation: [],
          opacity: [],
          gain: [],
          bass: [],
          mid: [],
          treble: [],
        },
      },
    ],
    transitions: [],
    mix: { master_gain: 1, duck_gain: 0.25 },
    markers: [],
    export: {
      filename: "",
      size: "source",
      orientation: null,
      quality: "standard",
      copy_caption: false,
      audio_level: "limit",
    },
  };
}

describe("PreviewEngine", () => {
  const engine = new PreviewEngine();
  afterEach(() => engine.pause());

  it("stops on the last instant, not on a frame past the end", () => {
    // 10.02 s is 300.6 frames at 30 fps; the nearest frame lies past the end.
    engine.setProject(project(10.02), new Map());
    engine.play();
    engine.seek(10.02);

    engine.pause();

    expect(engine.currentTime).toBeLessThanOrEqual(engine.duration);
  });

  it("replays from the start after playing to the end", async () => {
    // 10.01 s is 300.3 frames at 30 fps; the nearest frame lies before the end.
    engine.setProject(project(10.01), new Map());
    engine.play();
    engine.seek(10.01);
    await vi.waitFor(() => expect(engine.isPlaying).toBe(false));

    engine.play();

    expect(engine.currentTime).toBeLessThan(1);
  });
});

describe("PreviewEngine shuttle and repeat", () => {
  const engine = new PreviewEngine();
  beforeEach(() => engine.setProject(project(10), new Map()));
  afterEach(() => {
    engine.setRepeat(false, null);
    engine.pause();
    engine.seek(0);
  });

  it("doubles the speed with each press in one direction and starts over in the other", () => {
    engine.seek(5);
    const rates = ([1, 1, 1, 1, 1, -1, -1] as const).map((direction) => {
      engine.shuttle(direction);
      return engine.playbackRate;
    });
    expect(rates).toEqual([1, 2, 4, 8, 8, -1, -2]);

    engine.pause();
    expect(engine.playbackRate).toBe(1);
  });

  it("plays backward and stops at the start", async () => {
    engine.seek(0.05);
    engine.shuttle(-1);

    await vi.waitFor(() => expect(engine.isPlaying).toBe(false));

    expect(engine.currentTime).toBe(0);
    // There is nothing before it to play.
    engine.shuttle(-1);
    expect(engine.isPlaying).toBe(false);
  });

  it("starts in the range it repeats and comes back to it from its end", async () => {
    engine.setRepeat(true, { start: 2, end: 2.2 });
    engine.seek(8);
    engine.play();
    expect(engine.currentTime).toBeCloseTo(2);

    const seen: number[] = [];
    const stop = engine.subscribe((time) => seen.push(time));
    await vi.waitFor(() =>
      expect(seen.some((time, index) => index > 0 && time < seen[index - 1])).toBe(true),
    );
    stop();

    expect(engine.isPlaying).toBe(true);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(2);
  });

  it("repeats the whole project without a range", async () => {
    engine.setRepeat(true, null);
    engine.play();
    engine.seek(9.98);

    await vi.waitFor(() => expect(engine.currentTime).toBeLessThan(1));

    expect(engine.isPlaying).toBe(true);
  });
});

interface Call {
  name: string;
  args: unknown[];
}

/** A canvas whose 2D context records every call, since jsdom draws nothing. */
function recordingCanvas(size = 64): { canvas: HTMLCanvasElement; calls: Call[] } {
  const calls: Call[] = [];
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = (size * 9) / 16;
  const state: Record<string | symbol, unknown> = { canvas };
  const context = new Proxy(state, {
    get: (target, key) =>
      key in target
        ? target[key]
        : (...args: unknown[]) => {
            calls.push({ name: String(key), args });
          },
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  });
  canvas.getContext = (() => context) as unknown as HTMLCanvasElement["getContext"];
  return { canvas, calls };
}

/** The words drawn, without where. */
const wordsIn = (calls: Call[]) =>
  calls.filter((call) => call.name === "fillText").map(({ args }) => args[0]);

function located(missing = false): Map<string, SourceLocation> {
  return new Map([
    ["still", { path: "/media/still.png", version: "1", missing }],
    ["film", { path: "/media/film.mp4", version: "1", missing }],
    ["tone", { path: "/media/tone.wav", version: "1", missing }],
  ]);
}

describe("PreviewEngine drawing and media", () => {
  let engine = new PreviewEngine();
  beforeEach(() => {
    engine = new PreviewEngine();
  });
  afterEach(() => {
    engine.dispose();
    engine.attach(null);
    vi.restoreAllMocks();
  });

  it("draws missing media as a marked box instead of leaving it out", () => {
    const { canvas, calls } = recordingCanvas(640);
    engine.setProject(makeProject(), located(true));
    engine.attach(canvas);

    engine.seek(1);

    expect(wordsIn(calls).slice(-2)).toEqual(["!", "still.png"]);
  });

  it("leaves out the clip whose crop is being drawn over the picture", () => {
    const { canvas, calls } = recordingCanvas(640);
    engine.setProject(makeProject(), located(true));
    engine.attach(canvas);
    engine.seek(1);
    calls.length = 0;

    engine.leaveOut("first");
    expect(wordsIn(calls)).toEqual([]);
    engine.leaveOut(null);
    expect(wordsIn(calls)).toContain("still.png");
  });

  it("draws a loaded still through its crop", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(200);
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(100);
    const { canvas, calls } = recordingCanvas();
    const crop = { x: 0.5, y: 0, width: 0.5, height: 1 };
    engine.setProject(makeProject({ clips: [makeClip("first", "v1", 0, 2, { crop })] }), located());
    engine.attach(canvas);

    engine.seek(1);

    const drawn = calls.find((call) => call.name === "drawImage");
    expect(drawn?.args.slice(1, 5)).toEqual([100, 0, 100, 100]);
  });

  it("holds the clock while a shown video has no frames, then runs it", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const videos: HTMLVideoElement[] = [];
    // oxlint-disable-next-line typescript/no-deprecated -- bind() reports the deprecated overload
    const create = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const element = create(tag);
      if (tag === "video") videos.push(element as HTMLVideoElement);
      return element;
    });
    engine.setProject(
      makeProject({
        sources: [makeSource("film", "film.mp4", "video")],
        clips: [makeClip("shot", "v1", 0, 4, { kind: "video", source_id: "film" })],
      }),
      located(),
    );

    engine.play();
    await vi.waitFor(() => expect(engine.isWaiting).toBe(true));
    expect(engine.currentTime).toBe(0);

    Object.defineProperty(videos[0], "readyState", { configurable: true, value: 4 });
    await vi.waitFor(() => expect(engine.currentTime).toBeGreaterThan(0));
    expect(engine.isWaiting).toBe(false);

    engine.dispose();
    expect(videos[0].getAttribute("src")).toBeNull();
  });

  it("moves a title's last picture along until the edited one has loaded", () => {
    const loaded = new Set<string>();
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(function (
      this: HTMLImageElement,
    ) {
      return loaded.has(this.src);
    });
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(640);
    const { canvas, calls } = recordingCanvas();
    const title = {
      text: "Hello",
      size: 0.1,
      color: "#ffffff",
      align: "center" as const,
      x: 0.5,
      y: 0.5,
      outline: 0,
      outline_color: "#000000",
    };
    const words = (patch: Partial<typeof title>) =>
      makeProject({
        clips: [
          makeClip("words", "v2", 0, 2, {
            kind: "title",
            source_id: null,
            title: { ...title, ...patch },
          }),
        ],
      });
    engine.attach(canvas);
    engine.setProject(words({}), located());
    expect(wordsIn(calls)).toContain("Loading...");
    loaded.add(new URL(titleImageUrl(title, 640, 360), window.location.href).href);
    engine.render();

    calls.length = 0;
    engine.setProject(words({ x: 0.75, size: 0.2 }), located());

    // Twice the size about its anchor, which moved a quarter of the canvas (64 px wide) right.
    const drawn = calls.find((call) => call.name === "drawImage");
    expect(drawn?.args.slice(1)).toEqual([-48, -36, 128, 72]);
    expect(calls.some((call) => call.name === "fillText")).toBe(false);
  });

  it("plays sound at its clip's gain", () => {
    const volume = vi.spyOn(HTMLMediaElement.prototype, "volume", "set");
    engine.setProject(
      makeProject({
        sources: [makeSource("tone", "tone.wav", "audio")],
        clips: [makeClip("beep", "a1", 0, 4, { kind: "audio", source_id: "tone", gain: 0.5 })],
      }),
      located(),
    );

    engine.seek(1);

    expect(volume).toHaveBeenCalledWith(0.5);
  });
});

describe("PreviewEngine media problems and fidelity", () => {
  let engine = new PreviewEngine();
  const videos: HTMLVideoElement[] = [];
  const film = () =>
    makeProject({
      sources: [makeSource("film", "film.mp4", "video")],
      clips: [makeClip("shot", "v1", 0, 4, { kind: "video", source_id: "film" })],
    });
  beforeEach(() => {
    engine = new PreviewEngine();
    videos.length = 0;
    // oxlint-disable-next-line typescript/no-deprecated -- bind() reports the deprecated overload
    const create = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const element = create(tag);
      if (tag === "video") videos.push(element as HTMLVideoElement);
      return element;
    });
  });
  afterEach(() => {
    engine.dispose();
    engine.attach(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("names a file the browser rejects, draws it as such and stops waiting for it", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const { canvas, calls } = recordingCanvas(640);
    engine.setProject(film(), located());
    engine.attach(canvas);
    engine.play();
    await vi.waitFor(() => expect(engine.isWaiting).toBe(true));

    Object.defineProperty(videos[0], "error", { configurable: true, value: { code: 4 } });
    videos[0].dispatchEvent(new Event("error"));

    expect(engine.mediaProblems).toEqual([{ sourceId: "film", kind: "unsupported" }]);
    await vi.waitFor(() => expect(engine.currentTime).toBeGreaterThan(0));
    engine.pause();
    expect(wordsIn(calls)).toEqual(expect.arrayContaining(["film.mp4", "Format not supported"]));
  });

  it("reports a video with sound but no picture it can decode", () => {
    engine.setProject(film(), located());
    engine.seek(1);
    Object.defineProperty(videos[0], "videoWidth", { configurable: true, value: 0 });

    videos[0].dispatchEvent(new Event("loadedmetadata"));

    expect(engine.mediaProblems).toEqual([{ sourceId: "film", kind: "no-picture" }]);
  });

  it("reports a video that shows no picture for too long", () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    engine.setProject(film(), located());
    engine.seek(1);

    vi.advanceTimersByTime(MEDIA_STALL_MS - 1);
    expect(engine.mediaProblems).toEqual([]);
    vi.advanceTimersByTime(1);

    expect(engine.mediaProblems).toEqual([{ sourceId: "film", kind: "stalled" }]);
  });

  it("loads a failed file afresh on retry, and a teardown is not a failure", () => {
    engine.setProject(film(), located());
    engine.seek(1);
    Object.defineProperty(videos[0], "error", { configurable: true, value: { code: 3 } });
    videos[0].dispatchEvent(new Event("error"));
    expect(engine.mediaProblems).toEqual([{ sourceId: "film", kind: "decode" }]);

    engine.retry("film");

    expect(engine.mediaProblems).toEqual([]);
    expect(videos).toHaveLength(2);
    expect(videos[0].getAttribute("src")).toBeNull();
    // The released element's own teardown must not bring the problem back.
    videos[0].dispatchEvent(new Event("error"));
    expect(engine.mediaProblems).toEqual([]);
  });

  it("reports adjusted clips it cannot color and ones drawn from a reduced copy", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(1920);
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(1080);
    const graded = makeProject({
      clips: [
        makeClip("first", "v1", 0, 2, { adjust: { ...{ ...RESTING_ADJUST }, exposure: 0.3 } }),
      ],
    });
    const { canvas } = recordingCanvas();
    engine.attach(canvas);
    vi.spyOn(AdjustRenderer, "create").mockReturnValue(null);
    engine.setProject(graded, located());
    engine.seek(1);
    expect(engine.previewFidelity).toEqual({ adjustUnavailable: true, adjustReduced: false });

    engine.dispose();
    engine = new PreviewEngine();
    const fake = {
      setLut: vi.fn<AdjustRenderer["setLut"]>(),
      setSource: vi.fn<AdjustRenderer["setSource"]>(),
      render: vi.fn<AdjustRenderer["render"]>(),
      dispose: vi.fn<AdjustRenderer["dispose"]>(),
    };
    vi.spyOn(AdjustRenderer, "create").mockReturnValue(fake as unknown as AdjustRenderer);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn<() => void>(),
    } as unknown as CanvasRenderingContext2D);
    engine.attach(recordingCanvas().canvas);
    engine.setProject(graded, located());
    engine.seek(1);
    expect(engine.previewFidelity).toEqual({ adjustUnavailable: false, adjustReduced: true });
  });

  it("routes a style-only clip through AdjustRenderer, updates its LUT and drops back when cleared", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(640);
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(360);
    const fake = {
      setLut: vi.fn<AdjustRenderer["setLut"]>(),
      setSource: vi.fn<AdjustRenderer["setSource"]>(),
      render: vi.fn<AdjustRenderer["render"]>(),
      dispose: vi.fn<AdjustRenderer["dispose"]>(),
    };
    const createRenderer = vi
      .spyOn(AdjustRenderer, "create")
      .mockReturnValue(fake as unknown as AdjustRenderer);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn<() => void>(),
    } as unknown as CanvasRenderingContext2D);
    const { canvas, calls } = recordingCanvas();
    engine.attach(canvas);

    const firstEffect = { preset: "blue_hour" as const, strength: 0.8 };
    const styled = makeProject({
      clips: [
        makeClip("first", "v1", 0, 2, { adjust: { ...RESTING_ADJUST }, effect: firstEffect }),
      ],
    });
    engine.setProject(styled, located());

    expect(createRenderer).toHaveBeenCalledTimes(1);
    expect(fake.setLut).toHaveBeenCalledTimes(1);
    const firstLut = fake.setLut.mock.calls[0][0];
    expect(firstLut).toBeInstanceOf(Float32Array);
    expect(fake.setLut.mock.calls[0][1]).toBe(ADJUST_PREVIEW_LUT_SIZE);
    expect(firstLut).toEqual(buildAdjustLut(RESTING_ADJUST, ADJUST_PREVIEW_LUT_SIZE, firstEffect));
    expect(fake.render).toHaveBeenCalledTimes(1);
    const firstDraw = calls.find((call) => call.name === "drawImage");
    expect(firstDraw?.args[0]).toBeInstanceOf(HTMLCanvasElement);

    const nextEffect = { preset: "golden" as const, strength: 0.5 };
    engine.setProject(
      makeProject({
        clips: [
          makeClip("first", "v1", 0, 2, { adjust: { ...RESTING_ADJUST }, effect: nextEffect }),
        ],
      }),
      located(),
    );

    expect(fake.setLut).toHaveBeenCalledTimes(2);
    const secondLut = fake.setLut.mock.calls[1][0];
    expect(secondLut).toBeInstanceOf(Float32Array);
    expect(secondLut).toEqual(buildAdjustLut(RESTING_ADJUST, ADJUST_PREVIEW_LUT_SIZE, nextEffect));
    expect(secondLut).not.toEqual(firstLut);
    expect(fake.render).toHaveBeenCalledTimes(2);

    fake.setLut.mockClear();
    fake.render.mockClear();
    calls.length = 0;
    engine.setProject(
      makeProject({
        clips: [makeClip("first", "v1", 0, 2, { adjust: { ...RESTING_ADJUST }, effect: null })],
      }),
      located(),
    );

    expect(fake.setLut).not.toHaveBeenCalled();
    expect(fake.render).not.toHaveBeenCalled();
    const directDraw = calls.find((call) => call.name === "drawImage");
    expect(directDraw?.args[0]).toBeInstanceOf(HTMLImageElement);
  });

  it("names media errors by their code and measures a peak in either polarity", () => {
    expect(problemFromError({ code: 2 })).toBe("network");
    expect(problemFromError({ code: 3 })).toBe("decode");
    expect(problemFromError(null)).toBe("unsupported");
    expect(peakOf(new Float32Array([0.1, -0.8, 0.5]))).toBeCloseTo(0.8);
  });

  it("does not report a video as stuck because it is between seeks after showing a picture", () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    engine.setProject(film(), located());
    engine.seek(1);
    Object.defineProperty(videos[0], "readyState", { configurable: true, value: 2 });
    videos[0].dispatchEvent(new Event("loadeddata"));

    // A scrub or a play start leaves it seeking when the check comes round.
    Object.defineProperty(videos[0], "readyState", { configurable: true, value: 1 });
    vi.advanceTimersByTime(MEDIA_STALL_MS);

    expect(engine.mediaProblems).toEqual([]);
  });
});

/** Sets a media property jsdom keeps read-only, on this element alone. */
function setMedia(
  element: HTMLMediaElement,
  key: "paused" | "readyState" | "seeking",
  value: unknown,
) {
  Object.defineProperty(element, key, { configurable: true, value });
}

describe("PreviewEngine seeking", () => {
  let engine = new PreviewEngine();
  let elements: HTMLMediaElement[] = [];
  const video = () => elements.find((element) => element instanceof HTMLVideoElement)!;
  const audio = () => elements.find((element) => element instanceof HTMLAudioElement)!;
  beforeEach(() => {
    engine = new PreviewEngine();
    const setSource = vi.spyOn(HTMLMediaElement.prototype, "src", "set");
    elements = setSource.mock.contexts as HTMLMediaElement[];
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      setMedia(this, "paused", false);
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      setMedia(this, "paused", true);
    });
  });
  afterEach(() => {
    engine.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const shotWithSound = () =>
    makeProject({
      sources: [makeSource("film", "film.mp4", "video"), makeSource("tone", "tone.wav", "audio")],
      clips: [
        makeClip("shot", "v1", 0, 4, { kind: "video", source_id: "film" }),
        makeClip("sound", "a1", 0, 4, { kind: "audio", source_id: "tone" }),
      ],
    });

  it("starts playing without seeking media that already shows the playhead's frame", () => {
    engine.setProject(shotWithSound(), located());
    engine.seek(1);
    for (const element of [video(), audio()]) {
      setMedia(element, "readyState", 4);
      element.currentTime = 1;
    }
    const seek = vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set");

    engine.play();

    expect(seek).not.toHaveBeenCalled();
    expect(video().paused).toBe(false);
    expect(audio().paused).toBe(false);
  });

  it("puts a paused video on the last scrubbed position once its earlier seek lands", () => {
    engine.setProject(shotWithSound(), located());
    setMedia(video(), "readyState", 4);
    engine.seek(1);
    expect(video().currentTime).toBe(1);

    setMedia(video(), "seeking", true);
    engine.seek(2);
    engine.seek(3);
    setMedia(video(), "seeking", false);
    video().dispatchEvent(new Event("seeked"));

    expect(video().currentTime).toBe(3);
  });

  it("lets go of a clip's media as soon as the playhead has left it", () => {
    engine.setProject(
      makeProject({
        sources: [makeSource("film", "film.mp4", "video"), makeSource("tone", "tone.wav", "audio")],
        clips: [
          makeClip("shot", "v1", 0, 2, { kind: "video", source_id: "film" }),
          makeClip("early", "a1", 0, 2, { kind: "audio", source_id: "tone" }),
          makeClip("late", "a1", 30, 2, { kind: "audio", source_id: "tone" }),
        ],
      }),
      located(),
    );
    engine.seek(1);
    const [shot, early] = [video(), audio()];
    expect(early.getAttribute("src")).not.toBeNull();

    engine.seek(3);

    expect(shot.getAttribute("src")).toBeNull();
    expect(early.getAttribute("src")).toBeNull();
  });

  it("holds picture and sound until both can play, then starts them together", async () => {
    engine.setProject(shotWithSound(), located());
    setMedia(video(), "readyState", 4);
    engine.seek(1);

    engine.play();
    expect(engine.isWaiting).toBe(true);
    expect(video().paused).toBe(true);

    setMedia(audio(), "readyState", 4);
    await vi.waitFor(() => expect(engine.isWaiting).toBe(false));
    expect(video().paused).toBe(false);
    expect(audio().paused).toBe(false);
  });

  it("holds for an element still seeking, though it reports the data it had", () => {
    engine.setProject(shotWithSound(), located());
    for (const element of [video(), audio()]) setMedia(element, "readyState", 4);
    engine.seek(1);
    setMedia(audio(), "seeking", true);

    engine.play();

    expect(engine.isWaiting).toBe(true);
  });

  it("holds again after a seek during playback", () => {
    engine.setProject(shotWithSound(), located());
    for (const element of [video(), audio()]) setMedia(element, "readyState", 4);
    engine.play();
    expect(engine.isWaiting).toBe(false);

    setMedia(video(), "readyState", 1);
    engine.seek(3);

    expect(engine.isWaiting).toBe(true);
    expect(audio().paused).toBe(true);
  });

  it("keeps the clock and the sound running while a video falls behind", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    engine.setProject(shotWithSound(), located());
    for (const element of [video(), audio()]) setMedia(element, "readyState", 4);
    engine.play();

    setMedia(video(), "readyState", 1);
    audio().currentTime = 0.5;
    now = 500;

    await vi.waitFor(() => expect(engine.currentTime).toBeCloseTo(0.5));
    expect(engine.isWaiting).toBe(false);
    expect(audio().paused).toBe(false);
  });

  it("sends a video that fell behind ahead by as long as its last seek took", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    engine.setProject(shotWithSound(), located());
    for (const element of [video(), audio()]) setMedia(element, "readyState", 4);
    engine.play();
    const seek = vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set");

    now = 1000;
    video().dispatchEvent(new Event("seeking"));
    now = 1500;
    video().dispatchEvent(new Event("seeked"));
    now = 2000;

    await vi.waitFor(() => expect(seek.mock.contexts).toContain(video()));
    expect(seek.mock.calls[seek.mock.contexts.indexOf(video())]).toEqual([2.5]);
    expect(engine.currentTime).toBeCloseTo(2);
  });

  it("runs the clock on the sound, so a sound slow to start holds it rather than lags it", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    engine.setProject(shotWithSound(), located());
    for (const element of [video(), audio()]) setMedia(element, "readyState", 4);
    engine.play();
    const seek = vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set");

    now = 300;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(engine.currentTime).toBe(0);

    audio().currentTime = 0.04;
    seek.mockClear();
    now = 310;
    await vi.waitFor(() => expect(engine.currentTime).toBeCloseTo(0.04));
    expect(seek).not.toHaveBeenCalled();
  });

  it("pauses on the frame the picture shows, so playing again needs no seek", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    engine.setProject(shotWithSound(), located());
    for (const element of [video(), audio()]) setMedia(element, "readyState", 4);
    engine.play();
    now = 1000;
    await vi.waitFor(() => expect(video().currentTime).toBe(1));
    // The picture runs a little ahead of the clock, within the drift playback allows.
    for (const element of [video(), audio()]) element.currentTime = 1.1;
    const seek = vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set");

    engine.pause();
    engine.play();

    expect(engine.currentTime).toBeCloseTo(1.1);
    expect(seek).not.toHaveBeenCalled();
    expect(engine.isWaiting).toBe(false);
  });

  it("sounds a moment of the playhead's audio for each scrub, then falls silent", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    engine.setProject(shotWithSound(), located());
    for (const element of [video(), audio()]) setMedia(element, "readyState", 4);

    engine.scrub(1);

    expect(audio().paused).toBe(false);
    expect(audio().currentTime).toBe(1);
    expect(video().paused).toBe(true);
    vi.advanceTimersByTime(SCRUB_GRAIN_MS);
    expect(audio().paused).toBe(true);

    engine.seek(2);
    expect(audio().paused).toBe(true);
  });

  it("keeps sounding while a scrub keeps moving, and seeks only when it jumps", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    engine.setProject(shotWithSound(), located());
    for (const element of [video(), audio()]) setMedia(element, "readyState", 4);
    engine.scrub(1);
    const seek = vi.spyOn(HTMLMediaElement.prototype, "currentTime", "set");

    vi.advanceTimersByTime(SCRUB_GRAIN_MS - 10);
    engine.scrub(1.05);
    vi.advanceTimersByTime(SCRUB_GRAIN_MS - 10);

    expect(audio().paused).toBe(false);
    expect(seek.mock.contexts).not.toContain(audio());
    engine.scrub(3);
    expect(audio().currentTime).toBe(3);
  });

  it("reports sound that never loads, so the preroll does not wait for it forever", () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    engine.setProject(
      makeProject({
        sources: [makeSource("tone", "tone.wav", "audio")],
        clips: [makeClip("sound", "a1", 0, 4, { kind: "audio", source_id: "tone" })],
      }),
      located(),
    );

    vi.advanceTimersByTime(MEDIA_STALL_MS);

    expect(engine.mediaProblems).toEqual([{ sourceId: "tone", kind: "stalled" }]);
  });

  it("disposes WebGL adjusters when their clips are removed from the project", () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(640);
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(360);
    const fake = {
      setLut: vi.fn<AdjustRenderer["setLut"]>(),
      setSource: vi.fn<AdjustRenderer["setSource"]>(),
      render: vi.fn<AdjustRenderer["render"]>(),
      dispose: vi.fn<AdjustRenderer["dispose"]>(),
    };
    vi.spyOn(AdjustRenderer, "create").mockReturnValue(fake as unknown as AdjustRenderer);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn<() => void>(),
    } as unknown as CanvasRenderingContext2D);
    engine.attach(recordingCanvas().canvas);

    const graded = makeProject({
      sources: [makeSource("still", "still.png", "image")],
      clips: [
        makeClip("c1", "v1", 0, 4, {
          kind: "image",
          source_id: "still",
          adjust: { ...RESTING_ADJUST, exposure: 0.4 },
        }),
      ],
    });
    engine.setProject(graded, located());
    engine.seek(1);
    expect(fake.dispose).not.toHaveBeenCalled();

    engine.setProject(makeProject({ sources: graded.sources, clips: [] }), located());
    expect(fake.dispose).toHaveBeenCalledTimes(1);
  });

  it("reads each track's level where its clips come together, also after one moves", () => {
    const made: { kind: string; to: unknown[] }[] = [];
    const node = (kind: string) => {
      const self = {
        kind,
        to: [] as unknown[],
        gain: { value: 1 },
        frequency: { value: 0 },
        Q: { value: 0 },
        fftSize: 0,
        connect(next: unknown) {
          self.to.push(next);
          return next;
        },
        disconnect() {
          self.to.length = 0;
        },
        getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0.25),
      };
      made.push(self);
      return self;
    };
    class FakeAudioContext {
      state: AudioContextState = "running";
      destination = node("speakers");
      close = async () => undefined;
      createGain = () => node("gain");
      createBiquadFilter = () => node("filter");
      createChannelSplitter = () => node("splitter");
      createAnalyser = () => node("meter");
      createMediaElementSource = () => node("source");
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const beep = (track: string) =>
      makeProject({
        sources: [makeSource("tone", "tone.wav", "audio")],
        clips: [makeClip("beep", track, 0, 4, { kind: "audio", source_id: "tone" })],
      });

    try {
      engine.setProject(beep("a1"), located());
      expect(engine.readTrackMeter("a1")).toBeNull();
      engine.play();
      expect(engine.readTrackMeter("a1")).toBe(0.25);
      expect(engine.readTrackMeter("a2")).toBeNull();

      engine.setProject(beep("a2"), located());
      expect(engine.readTrackMeter("a2")).toBe(0.25);
      // Two meters for the mix and one for each track the clip has been on.
      expect(made.filter((item) => item.kind === "meter")).toHaveLength(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("resumes a suspended AudioContext when playback starts", () => {
    const resume = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    const node = {
      connect: vi.fn<() => void>(),
      disconnect: vi.fn<() => void>(),
      gain: { value: 1 },
      channelCount: 2,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
      fftSize: 256,
    };
    class FakeAudioContext {
      state: AudioContextState = "suspended";
      destination = node;
      resume = resume;
      close = close;
      createGain() {
        return { ...node };
      }
      createChannelSplitter() {
        return { ...node };
      }
      createAnalyser() {
        return { ...node };
      }
      createMediaElementSource() {
        return { ...node };
      }
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);

    try {
      engine.setProject(shotWithSound(), located());
      engine.play();
      expect(resume).toHaveBeenCalledTimes(1);

      engine.pause();
      engine.play();
      expect(resume).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
