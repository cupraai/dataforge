import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  RESTING_EFFECTS,
  createEffectsChain,
  fadeGainAt,
  isEqIdentity,
  type EffectsChain,
} from "@/entities/edit/audioEffects";
import { audioProxyUrl, prepareAudioProxy } from "@/entities/edit/audioProxy";
import { measureVideoLoudness } from "@/features/editing/video/api/videoEdit";
import {
  toVideoEditSpec,
  videoLoudnessKey,
  type VideoEditDraft,
} from "@/features/editing/video/videoEdit";
import { formatApiError, isAbortError } from "@/shared/api/http";
import { VIDEO_PROJECT_LOUDNESS_TARGET_LUFS } from "@/shared/constants";
import { useChanged } from "@/shared/hooks/useChanged";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import type { VideoEditSpec } from "@/shared/types";

/** Settling time before a proxy render or loudness measurement starts after a change. */
const PREVIEW_DEBOUNCE_MS = 400;
/** Drift a playing proxy audio element may build up before snapping back to the video clock. */
const PLAYING_DRIFT_SECONDS = 0.12;
const PAUSED_DRIFT_SECONDS = 0.04;

export interface UseVideoAudioPreviewOptions {
  editMode: boolean;
  path: string | undefined;
  hasAudio: boolean | null;
  ready: boolean;
  playing: boolean;
  playheadTime: number;
  muted: boolean;
  comparing: boolean;
  draft: VideoEditDraft;
  duration: number;
  activeMediaRef: RefObject<HTMLVideoElement | null>;
  videoRef: RefObject<HTMLVideoElement | null>;
  standbyVideoRef?: RefObject<HTMLVideoElement | null>;
  mountedRef: RefObject<boolean>;
}

export interface VideoAudioPreview {
  preparingPreview: boolean;
  previewError: string | null;
  measuring: boolean;
  previewLimited: boolean;
  /** Ensures and resumes the Web Audio graph inside a user gesture. */
  activateAudio: (requireGraph?: boolean) => void;
}

interface PreviewGraph {
  context: AudioContext;
  chain: EffectsChain;
  gain: GainNode;
  sources: WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>;
}

interface ReadyProxy {
  key: string;
  url: string;
}

interface SyncState {
  draft: VideoEditDraft;
  comparing: boolean;
  muted: boolean;
  normalizeGain: number;
  proxyActive: boolean;
  activeVideo: HTMLVideoElement | null;
  videos: ReadonlyArray<HTMLVideoElement | null>;
}

function proxyKey(draft: VideoEditDraft, hasAudio: boolean | null): string | null {
  if (hasAudio === false || draft.volume <= 0) return null;
  const noise = draft.audioEffects.noise_reduction;
  if (noise <= 0 && draft.pitch === 0) return null;
  return `${noise.toFixed(4)}|${draft.pitch}`;
}

function needsWebAudio(draft: VideoEditDraft, normalizeGain: number): boolean {
  return (
    draft.volume > 1 ||
    draft.fadeIn > 0 ||
    draft.fadeOut > 0 ||
    !isEqIdentity(draft.audioEffects) ||
    (draft.level === "normalize" && Math.abs(normalizeGain - 1) > 1e-6)
  );
}

/** Owns the imperative Web Audio graph and synced proxy `<audio>` outside React state. */
class VideoAudioController {
  private graph: PreviewGraph | null = null;
  private proxyEl: HTMLAudioElement | null = null;
  private proxyUrl: string | null = null;

  private attach(element: HTMLMediaElement | null): void {
    const graph = this.graph;
    if (!graph || !element || graph.sources.has(element)) return;
    const source = graph.context.createMediaElementSource(element);
    source.connect(graph.chain.input);
    graph.sources.set(element, source);
  }

  /** Returns false when Web Audio is unavailable in this browser. */
  ensureGraph(
    elements: ReadonlyArray<HTMLMediaElement | null>,
    effects: VideoEditDraft["audioEffects"],
  ): boolean {
    if (typeof AudioContext === "undefined") return false;
    try {
      if (!this.graph) {
        const context = new AudioContext();
        const chain = createEffectsChain(context);
        const gain = context.createGain();
        chain.output.connect(gain).connect(context.destination);
        chain.update(effects);
        this.graph = { context, chain, gain, sources: new WeakMap() };
      }
      if (this.graph.context.state === "suspended") {
        void this.graph.context.resume().catch(() => undefined);
      }
      for (const el of elements) this.attach(el);
      this.attach(this.proxyEl);
      return true;
    } catch {
      return false;
    }
  }

  setProxyUrl(url: string | null): void {
    if (!url) {
      if (this.proxyEl) {
        this.proxyEl.pause();
        this.proxyEl.removeAttribute("src");
      }
      this.proxyUrl = null;
      return;
    }
    if (!this.proxyEl) {
      this.proxyEl = document.createElement("audio");
      this.proxyEl.preload = "auto";
    }
    if (this.proxyUrl !== url) {
      this.proxyUrl = url;
      this.proxyEl.src = url;
    }
    this.attach(this.proxyEl);
  }

  sync({ draft, comparing, muted, normalizeGain, proxyActive, activeVideo, videos }: SyncState) {
    const activeAt = activeVideo?.currentTime ?? 0;
    const fade = fadeGainAt(draft, activeAt);
    const rawLevel = comparing ? 1 : draft.volume * fade * normalizeGain;
    const silent = muted || (!comparing && draft.volume <= 0);

    for (const video of videos) {
      if (!video) continue;
      video.preservesPitch = true;
      video.playbackRate = draft.speed;
      video.muted = proxyActive ? true : video === activeVideo ? silent : true;
    }

    const proxyEl = this.proxyEl;
    if (proxyEl) {
      if (proxyActive && activeVideo) {
        proxyEl.preservesPitch = true;
        proxyEl.playbackRate = draft.speed;
        proxyEl.muted = false;
        const drift = Math.abs(proxyEl.currentTime - activeVideo.currentTime);
        if (!activeVideo.paused) {
          if (drift > PLAYING_DRIFT_SECONDS * draft.speed && !proxyEl.seeking) {
            proxyEl.currentTime = activeVideo.currentTime;
          }
          if (proxyEl.paused) void proxyEl.play().catch(() => undefined);
        } else {
          if (!proxyEl.paused) proxyEl.pause();
          if (drift > PAUSED_DRIFT_SECONDS && !proxyEl.seeking) {
            proxyEl.currentTime = activeVideo.currentTime;
          }
        }
      } else if (!proxyEl.paused) {
        proxyEl.pause();
      }
    }

    const soundingEl: HTMLMediaElement | null = proxyActive ? proxyEl : activeVideo;
    if (this.graph && soundingEl) {
      this.attach(soundingEl);
      if (this.graph.sources.has(soundingEl)) {
        this.graph.chain.update(comparing ? RESTING_EFFECTS : draft.audioEffects);
        this.graph.gain.gain.value = silent ? 0 : rawLevel;
        soundingEl.volume = 1;
        return;
      }
    }
    if (soundingEl) {
      soundingEl.volume = Math.min(1, Math.max(0, rawLevel));
    }
  }

  dispose(): void {
    this.setProxyUrl(null);
    this.proxyEl = null;
    void this.graph?.context.close().catch(() => undefined);
    this.graph = null;
  }
}

/** Live Web Audio shaping, loudness normalization, and synced server-proxy audio for video edit. */
export function useVideoAudioPreview({
  editMode,
  path,
  hasAudio,
  ready,
  playing,
  playheadTime,
  muted,
  comparing,
  draft,
  duration,
  activeMediaRef,
  videoRef,
  standbyVideoRef,
  mountedRef,
}: UseVideoAudioPreviewOptions): VideoAudioPreview {
  const [proxy, setProxy] = useState<ReadyProxy | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loudness, setLoudness] = useState<{ key: string; lufs: number | null } | null>(null);
  const [previewLimited, setPreviewLimited] = useState(false);

  const controllerRef = useRef<VideoAudioController | null>(null);

  const draftRef = useLatestRef(draft);
  const comparingRef = useLatestRef(comparing);
  const mutedRef = useLatestRef(muted);
  const hasAudioRef = useLatestRef(hasAudio);

  const editModeChanged = useChanged(editMode);
  const pathChanged = useChanged(path);
  if (editModeChanged || (pathChanged && editMode)) {
    setProxy(null);
    setPreviewError(null);
    setLoudness(null);
  }

  useEffect(() => {
    const controller = new VideoAudioController();
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  // Noise reduction and pitch: rendered by the server as lossless FLAC, played clock-synced.
  const wantedProxy = proxyKey(draft, hasAudio);
  useEffect(() => {
    if (!editMode || !path || wantedProxy === null) return;
    if (proxy?.key === wantedProxy) return;
    const request = {
      path,
      noiseReduction: draftRef.current.audioEffects.noise_reduction,
      pitch: draftRef.current.pitch,
      original: true,
    };
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void prepareAudioProxy(request, abort.signal)
        .then(() => {
          if (!mountedRef.current) return;
          setPreviewError(null);
          setProxy({ key: wantedProxy, url: audioProxyUrl(request) });
        })
        .catch((error: unknown) => {
          if (isAbortError(error) || !mountedRef.current) return;
          setPreviewError(formatApiError(error));
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [draftRef, editMode, mountedRef, path, proxy?.key, wantedProxy]);

  // Normalize plays at the exact gain the render will apply, measured server-side.
  const measuredKey =
    editMode &&
    path &&
    ready &&
    hasAudio !== false &&
    draft.volume > 0 &&
    draft.level === "normalize"
      ? JSON.stringify(videoLoudnessKey(toVideoEditSpec(draft, duration)))
      : null;
  useEffect(() => {
    if (!path || measuredKey === null || loudness?.key === measuredKey) return;
    const abort = new AbortController();
    const body = JSON.parse(measuredKey) as VideoEditSpec;
    const timer = window.setTimeout(() => {
      void measureVideoLoudness(path, body, abort.signal)
        .then((result) => {
          if (!mountedRef.current) return;
          setPreviewError(null);
          setLoudness({ key: measuredKey, lufs: result.integrated_lufs });
        })
        .catch((error: unknown) => {
          if (!isAbortError(error) && mountedRef.current) setPreviewError(formatApiError(error));
        });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [loudness?.key, measuredKey, mountedRef, path]);

  const normalizeGain =
    measuredKey !== null && loudness?.key === measuredKey && loudness.lufs !== null
      ? 10 ** ((VIDEO_PROJECT_LOUDNESS_TARGET_LUFS - loudness.lufs) / 20)
      : 1;
  const normalizeGainRef = useLatestRef(normalizeGain);

  const useProxy =
    editMode &&
    hasAudio !== false &&
    !comparing &&
    draft.volume > 0 &&
    !muted &&
    wantedProxy !== null &&
    proxy?.key === wantedProxy;
  const useProxyRef = useLatestRef(useProxy);

  useEffect(() => {
    controllerRef.current?.setProxyUrl(editMode && proxy?.url ? proxy.url : null);
  }, [editMode, path, proxy?.url]);

  const runSync = useCallback(() => {
    if (!editMode) return;
    controllerRef.current?.sync({
      draft: draftRef.current,
      comparing: comparingRef.current,
      muted: mutedRef.current,
      normalizeGain: normalizeGainRef.current,
      proxyActive: useProxyRef.current,
      activeVideo: activeMediaRef.current,
      videos: [videoRef.current, standbyVideoRef?.current ?? null],
    });
  }, [
    activeMediaRef,
    comparingRef,
    draftRef,
    editMode,
    mutedRef,
    normalizeGainRef,
    standbyVideoRef,
    useProxyRef,
    videoRef,
  ]);

  useEffect(() => {
    if (!editMode) return;
    runSync();
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      runSync();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [
    comparing,
    draft,
    editMode,
    muted,
    normalizeGain,
    path,
    playheadTime,
    playing,
    proxy,
    runSync,
  ]);

  const activateAudio = useCallback(
    (requireGraph = false) => {
      if (!editMode || hasAudioRef.current === false) return;
      const controller = controllerRef.current;
      if (!controller) return;
      if (
        requireGraph ||
        useProxyRef.current ||
        needsWebAudio(draftRef.current, normalizeGainRef.current)
      ) {
        const wired = controller.ensureGraph(
          [videoRef.current, standbyVideoRef?.current ?? null],
          comparingRef.current ? RESTING_EFFECTS : draftRef.current.audioEffects,
        );
        if (!wired) setPreviewLimited(true);
      }
      runSync();
    },
    [
      comparingRef,
      draftRef,
      editMode,
      hasAudioRef,
      normalizeGainRef,
      runSync,
      standbyVideoRef,
      useProxyRef,
      videoRef,
    ],
  );

  return {
    preparingPreview: wantedProxy !== null && proxy?.key !== wantedProxy && previewError === null,
    previewError,
    measuring: measuredKey !== null && loudness?.key !== measuredKey && previewError === null,
    previewLimited,
    activateAudio,
  };
}
