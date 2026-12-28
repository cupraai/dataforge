import { createEffectsChain, type EffectsChain } from "@/entities/edit/audioEffects";
import { ADJUST_PREVIEW_LUT_SIZE } from "@/shared/constants";
import { AdjustRenderer } from "@/entities/edit/adjustRenderer";
import { buildAdjustLut, isAdjustIdentity, isGlobalIdentity } from "@/entities/edit/colorAdjust";
import { mediaUrl } from "@/entities/asset/api/media";
import { titleImageUrl } from "@/entities/project/api/videoProjects";
import {
  layersAt,
  pictureTime,
  placement,
  sourceTimeAt,
  transitionFades,
  voicesAt,
  type Layer,
} from "./composition";
import type { VideoProjectTitle } from "@/shared/types";
import { effectsAt, EQ_PROPERTIES } from "./keyframes";
import { isAnimated } from "./rules";
import {
  clipEnd,
  projectDuration,
  sourceById,
  type Clip,
  type Project,
  type TimeRange,
} from "./timeline";
import {
  MEDIA_PROBLEM_LABELS,
  MEDIA_STALL_MS,
  problemFromError,
  type MediaProblemKind,
} from "@/shared/lib/mediaProblems";

/** Drift a playing element may build up before it is put back on the clock. */
const PLAYING_DRIFT_SECONDS = 0.12;
/** How long each move of a scrub sounds, as an editor's audio scrub does; moves run together. */
export const SCRUB_GRAIN_MS = 90;
/** How long sound just started may take to move before the clock runs on without it. */
const SOUND_START_SECONDS = 0.5;
/** A late element is sent at most this far ahead of the clock, however slow its last seek was. */
const MAX_SEEK_LEAD_SECONDS = 2;
/** How early an upcoming clip is cued, so the cut does not wait for a seek. */
const CUE_AHEAD_SECONDS = 1.5;
/** The colour-adjusted copy of a clip is drawn no wider than this. */
export const MAX_ADJUST_WIDTH = 960;
/** The fastest J and L play; each press in the same direction doubles the speed up to it. */
const MAX_SHUTTLE_RATE = 8;
/** Sound is left out above this speed, and backward: it would only be noise. */
const MAX_HEARD_RATE = 2;
/** What browsers accept as an element's playback rate. */
const MAX_ELEMENT_RATE = 16;
/** Samples per meter reading: about 21 ms at 48 kHz, short enough to catch a transient. */
const METER_WINDOW = 1024;

/** A source the browser could not play, named so the person knows what to do about it. */
export interface MediaProblem {
  sourceId: string;
  kind: MediaProblemKind;
}

/** What the timeline monitor is not showing exactly as the export will draw it. */
export interface PreviewFidelity {
  /** Color adjustments could not be drawn here, so adjusted clips show their original colors. */
  adjustUnavailable: boolean;
  /** An adjusted clip is drawn from a copy narrower than its source. */
  adjustReduced: boolean;
}

/** A clip's file at one moment, before its crop and colors. */
export interface SourcePicture {
  source: CanvasImageSource;
  sourceWidth: number;
  sourceHeight: number;
}

/** A track's sound on its way to the mix, where its level is read. */
interface Bus {
  input: GainNode;
  meter: AnalyserNode;
}

/** Peak sample magnitude of each channel of the preview's mix; 1 is full scale. */
export interface MeterReading {
  left: number;
  right: number;
}

export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak;
}

const RESTING_FIDELITY: PreviewFidelity = { adjustUnavailable: false, adjustReduced: false };

export interface SourceLocation {
  path: string;
  /** Changes when the file does, so a relinked or accepted source is not served from cache. */
  version: string;
  missing: boolean;
}

export type EngineListener = (time: number) => void;

/** Names the noise-reduced proxy of one source at one strength. */
export function audioProxyKey(location: SourceLocation, strength: number): string {
  return `${location.path}|${location.version}|${strength.toFixed(4)}`;
}

interface AdjustSlot {
  canvas: HTMLCanvasElement;
  staging: HTMLCanvasElement;
  renderer: AdjustRenderer | null;
  key: string;
}

/**
 * Plays a project into one canvas, prerolling before each start, then on the wall clock.
 * A late video drops frames to catch up; each clip owns its element.
 */
export class PreviewEngine {
  private project: Project | null = null;
  private sources = new Map<string, SourceLocation>();
  private canvas: HTMLCanvasElement | null = null;
  private videos = new Map<string, HTMLVideoElement>();
  private audios = new Map<string, HTMLAudioElement>();
  private gains = new Map<string, GainNode>();
  /** Each sound clip's EQ, between its element and its gain. */
  private chains = new Map<string, EffectsChain>();
  /** Rendered proxies by ``audioProxyKey``; a clip plays its source until its proxy is in. */
  private proxies: ReadonlyMap<string, string> = new Map();
  private images = new Map<string, HTMLImageElement>();
  /** Each title's last picture, moved along with an edit until the edit's own is drawn. */
  private titles = new Map<string, { image: HTMLImageElement; title: VideoProjectTitle }>();
  /** How far ahead of the clock each element is sent when it falls behind: its seeks' cost. */
  private seekLeads = new WeakMap<HTMLMediaElement, number>();
  private adjusters = new Map<string, AdjustSlot>();
  private audioContext: AudioContext | null = null;
  private master: GainNode | null = null;
  private meters: [AnalyserNode, AnalyserNode] | null = null;
  private buses = new Map<string, Bus>();
  /** The track whose bus each clip's gain feeds; a clip can move to another track. */
  private routes = new Map<string, string>();
  private meterBuffer = new Float32Array(METER_WINDOW);
  /** Keyed by media URL, so relinking or accepting a changed file starts it afresh. */
  private failures = new Map<string, MediaProblemKind>();
  private problems: MediaProblem[] = [];
  private fidelity: PreviewFidelity = RESTING_FIDELITY;
  private listeners = new Set<EngineListener>();
  private stateListeners = new Set<() => void>();
  private drawListeners = new Set<() => void>();
  private frameRequest = 0;
  private clockStart = 0;
  private wallStart = 0;
  private time = 0;
  private playing = false;
  private waiting = false;
  /** Seconds of the timeline per second: negative plays backward. */
  private rate = 1;
  private repeating = false;
  private repeatSpan: TimeRange | null = null;
  /** Whether sound has moved since playback last started; until then it may take longer. */
  private soundMoved = false;
  /** True for a moment after each scrub, while the sound at the paused playhead plays. */
  private scrubbing = false;
  private scrubTimer = 0;
  private leftOut: string | null = null;

  attach(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
    this.render();
  }

  setProject(project: Project, sources: Map<string, SourceLocation>): void {
    this.project = project;
    this.sources = sources;
    const live = new Set(project.clips.map((clip) => clip.id));
    for (const [id, element] of this.videos)
      if (!live.has(id)) this.release(this.videos, id, element);
    for (const [id, element] of this.audios)
      if (!live.has(id)) this.release(this.audios, id, element);
    for (const [id, slot] of this.adjusters) {
      if (!live.has(id)) {
        slot.renderer?.dispose();
        this.adjusters.delete(id);
      }
    }
    for (const id of this.titles.keys()) if (!live.has(id)) this.titles.delete(id);
    const tracks = new Set(project.tracks.map((track) => track.id));
    for (const [id, bus] of this.buses) {
      if (tracks.has(id)) continue;
      bus.input.disconnect();
      this.buses.delete(id);
    }
    const liveImages = new Set<string>();
    for (const clip of project.clips) {
      const url =
        clip.kind === "title" && clip.title
          ? titleImageUrl(clip.title, project.width, project.height)
          : clip.kind === "image"
            ? this.urlFor(clip)
            : null;
      if (url) liveImages.add(url);
    }
    const held = new Set([...this.titles.values()].map((entry) => entry.image));
    for (const [url, image] of this.images) {
      if (!liveImages.has(url)) {
        if (!held.has(image)) image.removeAttribute("src");
        this.images.delete(url);
      }
    }
    if (this.time > this.duration) this.time = this.duration;
    this.updateProblems();
    this.sync();
    this.render();
  }

  /** Stops drawing one clip, whose whole file lies over the picture while it is cropped. */
  leaveOut(clipId: string | null): void {
    if (clipId === this.leftOut) return;
    this.leftOut = clipId;
    this.render();
  }

  /** A clip whose proxy arrives swaps to it in place, as a relinked file does. */
  setProxies(proxies: ReadonlyMap<string, string>): void {
    this.proxies = proxies;
    this.sync();
  }

  get duration(): number {
    return this.project ? projectDuration(this.project) : 0;
  }

  get currentTime(): number {
    return this.time;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** True while playback prerolls: a picture or sound at the playhead cannot play yet. */
  get isWaiting(): boolean {
    return this.waiting;
  }

  /** Seconds of the timeline played per second; negative is backward. */
  get playbackRate(): number {
    return this.rate;
  }

  /** Sources the browser failed to play; the same array until the set changes. */
  get mediaProblems(): MediaProblem[] {
    return this.problems;
  }

  /** The same object until a reading changes. */
  get previewFidelity(): PreviewFidelity {
    return this.fidelity;
  }

  /** The mix's peaks since the last reading's window; null until playback has started sound. */
  readMeter(): MeterReading | null {
    if (!this.meters) return null;
    const [left, right] = this.meters.map((meter) => {
      meter.getFloatTimeDomainData(this.meterBuffer);
      return peakOf(this.meterBuffer);
    });
    return { left, right };
  }

  /** The peak of one track's sound; null until playback has started sound. */
  readTrackMeter(trackId: string): number | null {
    const meter = this.buses.get(trackId)?.meter;
    if (!meter) return null;
    meter.getFloatTimeDomainData(this.meterBuffer);
    return peakOf(this.meterBuffer);
  }

  /** The canvas the timeline is drawn on, as `subscribeDraw` reports it; null without a monitor. */
  get picture(): HTMLCanvasElement | null {
    return this.canvas;
  }

  /** The clip's file as it is at the playhead, uncropped and ungraded; null until it loads. */
  sourcePicture(clipId: string): SourcePicture | null {
    const clip = this.project?.clips.find((item) => item.id === clipId);
    if (!clip || clip.kind === "audio" || clip.kind === "title" || this.failureFor(clip)) {
      return null;
    }
    // A video off the playhead has no element, and asking must not start one.
    if (clip.kind === "video" && !this.videos.has(clip.id)) return null;
    return this.pictureFor(clip);
  }

  /** Loads a failed source again, e.g. after it was converted or the server came back. */
  retry(sourceId: string): void {
    const location = this.sources.get(sourceId);
    if (!location) return;
    const url = mediaUrl(location.path, location.version);
    this.failures.delete(url);
    for (const pool of [this.videos, this.audios] as Map<string, HTMLMediaElement>[]) {
      for (const [id, element] of pool)
        if (element.dataset.url === url) this.release(pool, id, element);
    }
    this.updateProblems();
    this.sync();
    this.render();
  }

  subscribe(listener: EngineListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  /** Called after every frame drawn, also one that a seek or a loaded file brings late. */
  subscribeDraw(listener: () => void): () => void {
    this.drawListeners.add(listener);
    return () => this.drawListeners.delete(listener);
  }

  /** Plays ``span`` over and over, or the whole project when there is none. */
  setRepeat(on: boolean, span: TimeRange | null): void {
    this.repeating = on;
    this.repeatSpan = span;
  }

  private repeatRange(): TimeRange | null {
    if (!this.repeating || !this.project) return null;
    const whole = { start: 0, end: this.duration };
    if (!this.repeatSpan) return whole;
    const { start } = this.repeatSpan;
    const end = Math.min(this.repeatSpan.end, this.duration);
    // Too short to play, or past the end: the whole project instead.
    return end - start >= 2 / this.project.frame_rate ? { start, end } : whole;
  }

  seek(time: number): void {
    this.time = Math.max(0, Math.min(time, this.duration));
    const waiting = this.waiting;
    if (this.playing) this.preroll();
    this.sync();
    this.render();
    this.emit();
    if (this.waiting !== waiting) this.emitState();
  }

  /** A seek from dragging the playhead; while paused, the sound there plays for a moment. */
  scrub(time: number): void {
    if (!this.playing) {
      this.ensureAudioContext();
      this.scrubbing = true;
      window.clearTimeout(this.scrubTimer);
      this.scrubTimer = window.setTimeout(() => {
        this.scrubbing = false;
        this.sync();
      }, SCRUB_GRAIN_MS);
    }
    this.seek(time);
  }

  /** Starts at ``rate``, or changes to it while playing. */
  play(rate = 1): void {
    if (!this.project || (this.playing && rate === this.rate)) return;
    const { start, end } = this.repeatRange() ?? { start: 0, end: this.duration };
    if (rate > 0 && (this.time >= end - 1e-3 || this.time < start - 1e-3)) this.time = start;
    if (rate < 0 && this.time <= start + 1e-3) {
      if (!this.repeating) return;
      this.time = end;
    }
    this.ensureAudioContext();
    window.clearTimeout(this.scrubTimer);
    this.scrubbing = false;
    const looping = this.playing;
    this.playing = true;
    this.rate = rate;
    this.preroll();
    this.emitState();
    if (!looping) this.loop();
  }

  /** J and L: plays backward or forward, faster with each press in the same direction. */
  shuttle(direction: -1 | 1): void {
    const same = this.playing && Math.sign(this.rate) === direction;
    const rate = same ? this.rate * 2 : direction;
    this.play(Math.min(MAX_SHUTTLE_RATE, Math.max(-MAX_SHUTTLE_RATE, rate)));
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.waiting = false;
    // A paused playhead sits on a frame, never past the end; one that ran to the end stays there.
    if (this.project && this.time < this.duration) {
      const at = this.shownTime() ?? this.time;
      const frame = Math.round(at * this.project.frame_rate) / this.project.frame_rate;
      this.time = Math.min(frame, this.duration);
    }
    this.rate = 1;
    cancelAnimationFrame(this.frameRequest);
    this.sync();
    this.render();
    this.emitState();
    this.emit();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Releases media and audio; StrictMode may keep using the engine afterwards, and can. */
  dispose(): void {
    this.pause();
    window.clearTimeout(this.scrubTimer);
    this.scrubbing = false;
    for (const [id, element] of this.videos) this.release(this.videos, id, element);
    for (const [id, element] of this.audios) this.release(this.audios, id, element);
    for (const slot of this.adjusters.values()) slot.renderer?.dispose();
    this.adjusters.clear();
    for (const image of this.images.values()) image.removeAttribute("src");
    this.images.clear();
    this.titles.clear();
    void this.audioContext?.close().catch(() => undefined);
    this.audioContext = null;
    this.master = null;
    this.meters = null;
    this.buses.clear();
    this.routes.clear();
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.time);
  }

  private emitState(): void {
    for (const listener of this.stateListeners) listener();
  }

  private loop = (): void => {
    if (!this.playing) return;
    if (!this.waiting) {
      this.tick();
    } else if (this.mediaReady()) {
      this.roll();
      this.emitState();
    }
    if (this.ranOut()) return;
    this.sync();
    this.render();
    this.emit();
    this.frameRequest = requestAnimationFrame(this.loop);
  };

  /** At the end it repeats from the start or stops there; true once it has stopped. */
  private ranOut(): boolean {
    const range = this.repeatRange();
    const { start, end } = range ?? { start: 0, end: this.duration };
    const forward = this.rate > 0;
    const over = forward ? this.time >= end : this.time <= start;
    const outside = range !== null && (this.time < start - 1e-3 || this.time > end + 1e-3);
    if (!over && !outside) return false;
    if (range === null) {
      this.time = forward ? end : start;
      this.pause();
      return true;
    }
    this.time = forward ? start : end;
    this.preroll();
    return false;
  }

  /** Advances the clock, led by audible sound; never backwards, else on the wall clock. */
  private tick(): void {
    const now = performance.now();
    const wall = this.clockStart + ((now - this.wallStart) / 1000) * this.rate;
    const heard = this.rate > 0 ? this.heardTime() : null;
    const allowed =
      (this.soundMoved ? PLAYING_DRIFT_SECONDS : SOUND_START_SECONDS) * Math.max(1, this.rate);
    if (heard === null || Math.abs(heard - wall) > allowed) {
      this.time = wall;
    } else if (heard > this.time) {
      this.time = heard;
      this.clockStart = heard;
      this.wallStart = now;
      this.soundMoved = true;
    }
  }

  /** Where the first sound playing at the playhead is on the timeline. */
  private heardTime(): number | null {
    const project = this.project;
    if (!project) return null;
    for (const voice of voicesAt(project, pictureTime(project, this.time))) {
      const element = this.audios.get(voice.clip.id);
      if (!element || element.paused || element.seeking) continue;
      if (element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) continue;
      const { clip } = voice;
      return clip.start + (element.currentTime - clip.source_in) / clip.speed;
    }
    return null;
  }

  /** Where the top video's picture is on the timeline, while it plays within the allowed drift. */
  private shownTime(): number | null {
    const project = this.project;
    if (!project) return null;
    const top = layersAt(project, pictureTime(project, this.time))
      .filter((layer) => layer.clip.kind === "video")
      .pop();
    const element = top && this.videos.get(top.clip.id);
    if (!top || !element || element.paused || element.seeking) return null;
    if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;
    const { clip } = top;
    const time = clip.start + (element.currentTime - clip.source_in) / clip.speed;
    const onClip = time >= clip.start && time < clipEnd(clip);
    return onClip && Math.abs(time - this.time) <= PLAYING_DRIFT_SECONDS ? time : null;
  }

  /** Cues every element at the playhead, paused, and starts the clock at once if all can play. */
  private preroll(): void {
    this.waiting = true;
    this.sync();
    if (this.mediaReady()) this.roll();
  }

  /** Starts the clock from where it held; the next sync starts the elements together. */
  private roll(): void {
    this.waiting = false;
    this.soundMoved = false;
    this.clockStart = this.time;
    this.wallStart = performance.now();
  }

  /** Whether every picture and sound at the playhead can play now. */
  private mediaReady(): boolean {
    const project = this.project;
    // Backward, each picture is a seek of its own, so there is nothing to have ready.
    if (!project || this.rate < 0) return true;
    const time = pictureTime(project, this.time);
    const fades = transitionFades(project);
    const pictures = layersAt(project, time, fades).map((layer) => layer.clip);
    const sounds = voicesAt(project, time, fades).map((voice) => voice.clip);
    for (const clip of [...pictures, ...sounds]) {
      const pool: Map<string, HTMLMediaElement> | null =
        clip.kind === "video" ? this.videos : clip.kind === "audio" ? this.audios : null;
      // Missing or failed media would hold the clock forever; it shows as a marked box instead.
      if (!pool || !this.urlFor(clip) || this.failureFor(clip)) continue;
      const element = pool.get(clip.id);
      if (!element || element.seeking) return false;
      if (element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
    }
    return true;
  }

  private failureFor(clip: Clip): MediaProblemKind | undefined {
    const url = this.urlFor(clip);
    return url ? this.failures.get(url) : undefined;
  }

  /** Records the first problem a URL shows; later ones from the same file add nothing. */
  private fail(
    pool: Map<string, HTMLMediaElement>,
    id: string,
    element: HTMLMediaElement,
    kind: MediaProblemKind,
  ): void {
    const url = element.dataset.url;
    // A released element reports its own teardown; only one still in use speaks for its file.
    if (!url || pool.get(id) !== element || this.failures.has(url)) return;
    this.failures.set(url, kind);
    this.updateProblems();
    if (!this.playing) this.render();
  }

  private updateProblems(): void {
    const next: MediaProblem[] = [];
    for (const [sourceId, location] of this.sources) {
      if (location.missing) continue;
      const kind = this.failures.get(mediaUrl(location.path, location.version));
      if (kind) next.push({ sourceId, kind });
    }
    const same =
      next.length === this.problems.length &&
      next.every((item, index) => {
        const before = this.problems[index];
        return before.sourceId === item.sourceId && before.kind === item.kind;
      });
    if (same) return;
    this.problems = next;
    this.emitState();
  }

  private watchForFailure(
    pool: Map<string, HTMLMediaElement>,
    id: string,
    element: HTMLMediaElement,
  ): void {
    element.addEventListener("error", () =>
      this.fail(pool, id, element, problemFromError(element.error)),
    );
    if (element instanceof HTMLVideoElement) {
      // A file whose only picture stream the browser cannot decode may still load its sound.
      element.addEventListener("loadedmetadata", () => {
        if (element.videoWidth === 0) this.fail(pool, id, element, "no-picture");
      });
    }
    // Only the first load counts: a scrub or a play start can catch loaded media mid-seek.
    let loaded = false;
    element.addEventListener("loadeddata", () => (loaded = true), { once: true });
    // A background tab may defer loading media, so the wait only counts while it is shown.
    const check = () => {
      if (pool.get(id) !== element || loaded) return;
      if (document.visibilityState === "hidden") window.setTimeout(check, MEDIA_STALL_MS);
      else if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA && !element.error)
        this.fail(pool, id, element, "stalled");
    };
    window.setTimeout(check, MEDIA_STALL_MS);
  }

  /** Learns what the element's seeks cost, averaged over the last few, as its lead. */
  private measureSeeks(element: HTMLMediaElement): void {
    let started: number | null = null;
    element.addEventListener("seeking", () => (started = performance.now()));
    element.addEventListener("seeked", () => {
      if (started === null) return;
      const seconds = ((performance.now() - started) / 1000) * element.playbackRate;
      const before = this.seekLeads.get(element);
      const lead = before === undefined ? seconds : (before + seconds) / 2;
      this.seekLeads.set(element, Math.min(MAX_SEEK_LEAD_SECONDS, lead));
      started = null;
    });
  }

  private sourceFor(clip: Clip): SourceLocation | undefined {
    return clip.source_id ? this.sources.get(clip.source_id) : undefined;
  }

  private urlFor(clip: Clip): string | null {
    const location = this.sourceFor(clip);
    if (!location || location.missing) return null;
    const strength = clip.kind === "audio" ? clip.audio_effects.noise_reduction : 0;
    const proxy = strength > 0 ? this.proxies.get(audioProxyKey(location, strength)) : undefined;
    return proxy ?? mediaUrl(location.path, location.version);
  }

  private release<T extends HTMLMediaElement>(pool: Map<string, T>, id: string, element: T): void {
    element.pause();
    element.removeAttribute("src");
    element.load();
    pool.delete(id);
    this.gains.get(id)?.disconnect();
    this.gains.delete(id);
    this.chains.get(id)?.disconnect();
    this.chains.delete(id);
    this.routes.delete(id);
  }

  private videoFor(clip: Clip): HTMLVideoElement | null {
    const url = this.urlFor(clip);
    if (!url) return null;
    let element = this.videos.get(clip.id);
    if (element && element.dataset.url !== url) {
      this.release(this.videos, clip.id, element);
      element = undefined;
    }
    if (!element) {
      element = document.createElement("video");
      element.muted = true;
      element.playsInline = true;
      element.preload = "auto";
      element.dataset.url = url;
      element.src = url;
      // The seek that lands catches up with the playhead, so a fast scrub never ends stale.
      const settle = () => {
        if (this.playing) return;
        this.sync();
        this.render();
      };
      element.addEventListener("loadeddata", settle);
      element.addEventListener("seeked", settle);
      this.videos.set(clip.id, element);
      this.watchForFailure(this.videos, clip.id, element);
      this.measureSeeks(element);
    }
    return element;
  }

  private audioFor(clip: Clip): HTMLAudioElement | null {
    const url = this.urlFor(clip);
    if (!url) return null;
    let element = this.audios.get(clip.id);
    if (element && element.dataset.url !== url) {
      this.release(this.audios, clip.id, element);
      element = undefined;
    }
    if (!element) {
      element = new Audio();
      element.preload = "auto";
      element.dataset.url = url;
      element.src = url;
      element.preservesPitch = true;
      this.audios.set(clip.id, element);
      this.watchForFailure(this.audios, clip.id, element);
      this.measureSeeks(element);
      this.connectGain(clip.id, element);
    }
    return element;
  }

  private ensureAudioContext(): void {
    if (this.audioContext) {
      if (this.audioContext.state === "suspended") {
        void this.audioContext.resume().catch(() => undefined);
      }
      return;
    }
    if (typeof AudioContext === "undefined") return;
    try {
      const context = new AudioContext();
      // Every clip's gain feeds one master, which the meters read; mono sources count twice.
      const master = context.createGain();
      master.channelCount = 2;
      master.channelCountMode = "explicit";
      master.channelInterpretation = "speakers";
      master.connect(context.destination);
      const splitter = context.createChannelSplitter(2);
      master.connect(splitter);
      const meters = [0, 1].map((channel) => {
        const meter = context.createAnalyser();
        meter.fftSize = METER_WINDOW;
        splitter.connect(meter, channel);
        return meter;
      });
      this.audioContext = context;
      this.master = master;
      this.meters = [meters[0], meters[1]];
      if (context.state === "suspended") {
        void context.resume().catch(() => undefined);
      }
      for (const [id, element] of this.audios) this.connectGain(id, element);
    } catch {
      this.audioContext = null;
      this.master = null;
      this.meters = null;
    }
  }

  /** Gain above 1 needs Web Audio; without it the element's volume caps at 1. */
  private connectGain(id: string, element: HTMLAudioElement): void {
    if (!this.audioContext || !this.master || this.gains.has(id)) return;
    try {
      const source = this.audioContext.createMediaElementSource(element);
      const chain = createEffectsChain(this.audioContext);
      const gain = this.audioContext.createGain();
      source.connect(chain.input);
      // `sync` connects the gain on to its track.
      chain.output.connect(gain);
      this.gains.set(id, gain);
      this.chains.set(id, chain);
    } catch {
      // Already routed, or the browser refused; the element's own volume still works.
    }
  }

  /** Feeds a clip's sound through its track, made on first use, into the mix. */
  private route(clip: Clip, gain: GainNode): void {
    if (this.routes.get(clip.id) === clip.track_id || !this.audioContext || !this.master) return;
    let bus = this.buses.get(clip.track_id);
    if (!bus) {
      bus = { input: this.audioContext.createGain(), meter: this.audioContext.createAnalyser() };
      bus.meter.fftSize = METER_WINDOW;
      bus.input.connect(this.master);
      bus.input.connect(bus.meter);
      this.buses.set(clip.track_id, bus);
    }
    gain.disconnect();
    gain.connect(bus.input);
    this.routes.set(clip.id, clip.track_id);
  }

  /** Puts every element where the clock says it should be, and starts or stops it. */
  private sync(): void {
    const project = this.project;
    if (!project) return;
    const time = pictureTime(project, this.time);
    const fades = transitionFades(project);
    const visible = new Set(layersAt(project, time, fades).map((layer) => layer.clip.id));
    // Backward, elements stand still and are sought from picture to picture.
    const rolling = this.playing && !this.waiting && this.rate > 0;
    const heard = rolling && this.rate <= MAX_HEARD_RATE;

    for (const clip of project.clips) {
      if (clip.kind !== "video") continue;
      const existing = this.videos.get(clip.id);
      const active = visible.has(clip.id);
      if (!active && !isUpcoming(clip, time)) {
        if (existing) this.release(this.videos, clip.id, existing);
        continue;
      }
      const element = this.videoFor(clip);
      if (!element) continue;
      const target = active ? sourceTimeAt(clip, time) : clip.source_in;
      this.place(element, clip, target, active && rolling);
    }

    const voices = new Map(voicesAt(project, time, fades).map((voice) => [voice.clip.id, voice]));
    for (const clip of project.clips) {
      if (clip.kind !== "audio") continue;
      const voice = voices.get(clip.id);
      const existing = this.audios.get(clip.id);
      if (!voice && !isUpcoming(clip, time)) {
        if (existing) this.release(this.audios, clip.id, existing);
        continue;
      }
      const element = this.audioFor(clip);
      if (!element) continue;
      const level = voice?.gain ?? 0;
      this.chains.get(clip.id)?.update(
        effectsAt(clip, time),
        EQ_PROPERTIES.filter((band) => isAnimated(clip.keyframes[band])),
      );
      const gain = this.gains.get(clip.id);
      if (gain) {
        this.route(clip, gain);
        gain.gain.value = level;
        element.volume = 1;
      } else {
        element.volume = Math.min(1, level);
      }
      const target = voice ? sourceTimeAt(clip, time) : clip.source_in;
      this.place(element, clip, target, Boolean(voice) && (heard || this.scrubbing));
    }
  }

  private place(element: HTMLMediaElement, clip: Clip, target: number, run: boolean): void {
    if (element.readyState === HTMLMediaElement.HAVE_NOTHING) {
      // Called every frame while loading: one listener carries the latest target.
      element.dataset.pending = String(target);
      if (element.dataset.cueing) return;
      element.dataset.cueing = "1";
      element.addEventListener(
        "loadedmetadata",
        () => {
          delete element.dataset.cueing;
          const pending = Number(element.dataset.pending);
          if (Number.isFinite(pending)) element.currentTime = pending;
        },
        { once: true },
      );
      return;
    }
    const rate = run ? Math.max(1, this.rate) : 1;
    element.playbackRate = Math.min(MAX_ELEMENT_RATE, clip.speed * rate);
    const frame = 1 / (sourceById(this.project as Project, clip.source_id)?.frame_rate ?? 30);
    const drift = Math.abs(element.currentTime - target);
    if (run) {
      // A late video is sent ahead by its seek cost; a scrub plays sound from the playhead.
      const late = drift > (element.paused ? frame / 2 : PLAYING_DRIFT_SECONDS * rate);
      if (late && !element.seeking) {
        const behind = this.playing && element.currentTime < target;
        const lead = behind ? (this.seekLeads.get(element) ?? 0) : 0;
        const last = clip.source_in + clip.duration * clip.speed - frame;
        element.currentTime = Math.min(target + lead, Math.max(target, last));
      }
      if (element.paused) void element.play().catch(() => undefined);
    } else {
      if (!element.paused) element.pause();
      if (drift > frame / 2 && !element.seeking) element.currentTime = target;
    }
  }

  /** Draws the frame at the current time. Missing media is drawn as a marked box, never left out. */
  render(): void {
    const canvas = this.canvas;
    const project = this.project;
    if (!canvas || !project) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const layers = layersAt(project, pictureTime(project, this.time));
    // The last picture stays while a video seeks, avoiding a placeholder flash.
    if (layers.some((layer) => this.isBetweenFrames(layer.clip))) return;
    const scale = canvas.width / project.width;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.fillStyle = project.background;
    context.fillRect(0, 0, canvas.width, canvas.height);

    const fidelity = { adjustUnavailable: false, adjustReduced: false };
    for (const layer of layers) {
      if (layer.alpha <= 0 || layer.clip.id === this.leftOut) continue;
      this.drawLayer(context, project, layer, scale, fidelity);
    }
    if (
      fidelity.adjustUnavailable !== this.fidelity.adjustUnavailable ||
      fidelity.adjustReduced !== this.fidelity.adjustReduced
    ) {
      this.fidelity = fidelity;
      this.emitState();
    }
    for (const listener of this.drawListeners) listener();
  }

  private drawLayer(
    context: CanvasRenderingContext2D,
    project: Project,
    layer: Layer,
    scale: number,
    fidelity: PreviewFidelity,
  ): void {
    const { clip } = layer;
    const place = placement(project, clip, pictureTime(project, this.time));
    const width = place.width * scale;
    const height = place.height * scale;
    context.save();
    context.globalAlpha = layer.alpha;
    context.translate(place.centerX * scale, place.centerY * scale);
    context.rotate((place.rotation * Math.PI) / 180);

    if (clip.kind === "title" && this.drawTitle(context, clip, width, height)) {
      context.restore();
      return;
    }
    const failure = clip.kind === "title" ? undefined : this.failureFor(clip);
    const picture = failure ? null : this.pictureFor(clip);
    if (!picture) {
      const unusable = failure !== undefined || this.sourceFor(clip)?.missing === true;
      const name = sourceById(project, clip.source_id)?.name ?? "";
      const lines = failure ? [name, MEDIA_PROBLEM_LABELS[failure]] : [name];
      drawPlaceholder(context, width, height, unusable ? lines : ["Loading..."], unusable);
      context.restore();
      return;
    }
    const { source, sourceWidth, sourceHeight } = picture;
    const { crop } = clip;
    const adjusted = !isAdjustIdentity(clip.adjust, clip.effect);
    const sx = crop ? crop.x * sourceWidth : 0;
    const sy = crop ? crop.y * sourceHeight : 0;
    const sw = crop ? crop.width * sourceWidth : sourceWidth;
    const sh = crop ? crop.height * sourceHeight : sourceHeight;
    const drawn = adjusted ? this.adjusted(clip, source, sx, sy, sw, sh) : null;
    if (adjusted && !drawn) fidelity.adjustUnavailable = true;
    if (drawn && sw > MAX_ADJUST_WIDTH) fidelity.adjustReduced = true;
    if (drawn) context.drawImage(drawn, -width / 2, -height / 2, width, height);
    else context.drawImage(source, sx, sy, sw, sh, -width / 2, -height / 2, width, height);
    context.restore();
  }

  /**
   * Draws the title into its layer. While the server draws an edited one, its last picture is
   * moved and sized the same way, so a drag does not blink. False until there is any picture.
   */
  private drawTitle(
    context: CanvasRenderingContext2D,
    clip: Clip,
    width: number,
    height: number,
  ): boolean {
    const { title } = clip;
    if (!title) return false;
    const exact = this.pictureFor(clip);
    if (exact) this.titles.set(clip.id, { image: exact.source as HTMLImageElement, title });
    const last = this.titles.get(clip.id);
    if (!last) return false;
    const grown = title.size / last.title.size;
    context.drawImage(
      last.image,
      (title.x - last.title.x * grown - 0.5) * width,
      (title.y - last.title.y * grown - 0.5) * height,
      width * grown,
      height * grown,
    );
    return true;
  }

  /** Has no frame now: seeking after showing one, or catching up during playback. */
  private isBetweenFrames(clip: Clip): boolean {
    if (clip.kind !== "video" || !this.urlFor(clip) || this.failureFor(clip)) return false;
    const element = this.videos.get(clip.id);
    const rolling = this.playing && !this.waiting;
    if (!element) return rolling;
    return (
      (rolling || element.dataset.shown === "1") &&
      element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
    );
  }

  private pictureFor(clip: Clip): SourcePicture | null {
    if (clip.kind === "video") {
      const element = this.videos.get(clip.id) ?? this.videoFor(clip);
      if (!element || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;
      element.dataset.shown = "1";
      return {
        source: element,
        sourceWidth: element.videoWidth,
        sourceHeight: element.videoHeight,
      };
    }
    const url =
      clip.kind === "title" && clip.title && this.project
        ? titleImageUrl(clip.title, this.project.width, this.project.height)
        : this.urlFor(clip);
    if (!url) return null;
    let image = this.images.get(url);
    if (!image) {
      image = new Image();
      image.decoding = "async";
      image.addEventListener("load", () => {
        if (!this.playing) this.render();
      });
      image.src = url;
      this.images.set(url, image);
    }
    if (!image.complete || image.naturalWidth === 0) return null;
    return { source: image, sourceWidth: image.naturalWidth, sourceHeight: image.naturalHeight };
  }

  /** The clip's crop run through the same LUT and detail passes as the quick editor's preview. */
  private adjusted(
    clip: Clip,
    source: CanvasImageSource,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
  ): HTMLCanvasElement | null {
    let slot = this.adjusters.get(clip.id);
    if (!slot) {
      const canvas = document.createElement("canvas");
      slot = {
        canvas,
        staging: document.createElement("canvas"),
        renderer: AdjustRenderer.create(canvas),
        key: "",
      };
      this.adjusters.set(clip.id, slot);
    }
    const renderer = slot.renderer;
    if (!renderer) return null;
    const ratio = Math.min(1, MAX_ADJUST_WIDTH / Math.max(1, sw));
    const width = Math.max(2, Math.round(sw * ratio));
    const height = Math.max(2, Math.round(sh * ratio));
    for (const target of [slot.canvas, slot.staging]) {
      if (target.width !== width) target.width = width;
      if (target.height !== height) target.height = height;
    }
    const staging = slot.staging.getContext("2d");
    if (!staging) return null;
    staging.drawImage(source, sx, sy, sw, sh, 0, 0, width, height);
    const key = JSON.stringify([clip.adjust, clip.effect]);
    if (slot.key !== key) {
      renderer.setLut(
        isGlobalIdentity(clip.adjust, clip.effect)
          ? null
          : buildAdjustLut(clip.adjust, ADJUST_PREVIEW_LUT_SIZE, clip.effect),
        ADJUST_PREVIEW_LUT_SIZE,
      );
      slot.key = key;
    }
    renderer.setSource(slot.staging, width, height, false);
    const whole = { x: 0, y: 0, width: 1, height: 1 };
    renderer.render({
      view: whole,
      crop: whole,
      outputScale: 1,
      outputSize: { width, height },
      detail: { noiseReduction: clip.adjust.noise_reduction, definition: clip.adjust.definition },
      original: false,
    });
    return slot.canvas;
  }
}

/** Sizes of the words in a placeholder, in the page's own pixels. */
const PLACEHOLDER_PX = { text: 13, line: 19, icon: 22, gap: 6, band: 8, margin: 8 };

/** Stands in for a picture: plain while it loads, striped in amber when its file needs help. */
function drawPlaceholder(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  lines: string[],
  unusable: boolean,
): void {
  const { canvas } = context;
  // The canvas has pixels of its own; the words are as large as those beside it.
  const unit = canvas.width / (canvas.clientWidth || canvas.width);
  const { text, line, icon, gap, band, margin } = PLACEHOLDER_PX;
  context.beginPath();
  context.rect(-width / 2, -height / 2, width, height);
  context.clip();
  context.fillStyle = canvasColor(canvas, unusable ? "--video-bg" : "--media-scrim");
  context.fillRect(-width / 2, -height / 2, width, height);
  const color = canvasColor(canvas, unusable ? "--media-warning" : "--media-text");
  context.fillStyle = color;
  if (unusable) {
    const shown = context.globalAlpha;
    context.globalAlpha = shown * 0.1;
    context.fillRect(-width / 2, -height / 2, width, height);
    const step = band * unit * Math.SQRT2;
    context.beginPath();
    for (let x = -width / 2 - height; x < width / 2; x += 2 * step) {
      context.moveTo(x, height / 2);
      context.lineTo(x + height, -height / 2);
      context.lineTo(x + height + step, -height / 2);
      context.lineTo(x + step, height / 2);
    }
    context.fill();
    context.globalAlpha = shown;
  }

  const head = unusable ? icon + gap : 0;
  const block = (head + lines.length * line) * unit;
  if (block > height) return;
  const font = getComputedStyle(canvas).fontFamily || "sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  if (unusable) {
    const middle = -block / 2 + (icon / 2) * unit;
    context.strokeStyle = color;
    context.lineWidth = 1.75 * unit;
    context.beginPath();
    context.arc(0, middle, (icon / 2 - 1) * unit, 0, 2 * Math.PI);
    context.stroke();
    context.font = `600 ${text * unit}px ${font}`;
    context.fillText("!", 0, middle);
  }
  context.font = `${text * unit}px ${font}`;
  lines.forEach((words, index) => {
    const at = -block / 2 + (head + (index + 0.5) * line) * unit;
    context.fillText(words, 0, at, Math.max(1, width - 2 * margin * unit));
  });
}

/** Elements only where needed: each holds a request, and browsers allow six per server. */
function isUpcoming(clip: Clip, time: number): boolean {
  return clip.start > time && clip.start - time < CUE_AHEAD_SECONDS;
}

/** Theme tokens resolved at draw time, so the canvas follows the same colours as the page. */
function canvasColor(canvas: HTMLCanvasElement, token: string): string {
  return getComputedStyle(canvas).getPropertyValue(token).trim() || "gray";
}
