import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { useImageZoom } from "@/shared/zoom/useImageZoom";
import {
  candidateStageAspect,
  isOrphanedCandidate,
  isVideoEntry,
  type CandidateReviewEntry,
} from "@/entities/asset/model/candidateReview";
import { isVideo } from "@/entities/asset/model/itemKind";
import { galleryItemMediaUrl } from "@/entities/asset/model/thumbnail";
import { useChanged } from "@/shared/hooks/useChanged";
import { useNonPassiveWheel } from "@/shared/hooks/useNonPassiveWheel";
import { classNames } from "@/shared/lib/classNames";
import { isEditableTarget } from "@/shared/lib/isEditableTarget";
import { PlaybackCheckedVideo } from "@/shared/ui/PlaybackCheckedVideo";

export type CandidateCompareMode = "slide" | "side" | "hold";

/** Below this the two players read as the same moment, and correcting would fight the browser. */
const PLAYBACK_DRIFT_SECONDS = 0.1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface CandidateCompareStageProps {
  entry: CandidateReviewEntry;
  mode: CandidateCompareMode;
  suspended?: boolean;
}

/**
 * Candidate comparison stage supporting draggable Slider, synced Side by side (images or videos),
 * and Flip (hold pointer or Space to compare Now against Result).
 */
export function CandidateCompareStage({
  entry,
  mode,
  suspended = false,
}: CandidateCompareStageProps) {
  const slideBoxRef = useRef<HTMLDivElement>(null);
  const compareRef = useRef<HTMLDivElement>(null);
  const afterPaneRef = useRef<HTMLDivElement>(null);
  const players = useRef<Record<"before" | "after", HTMLVideoElement | null>>({
    before: null,
    after: null,
  });

  const [splitX, setSplitX] = useState(50);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [holdingNow, setHoldingNow] = useState(false);
  const [loadedSize, setLoadedSize] = useState<{ width: number; height: number } | null>(null);

  const orphaned = isOrphanedCandidate(entry);
  const video = isVideoEntry(entry);
  const effectiveMode: CandidateCompareMode = orphaned || video ? "side" : mode;

  const zoom = useImageZoom({
    resetKey: `${entry.path}:${effectiveMode}`,
    measureRef: afterPaneRef,
  });
  const { zoomed, panning, canvasStyle, toggleZoom } = zoom;

  useNonPassiveWheel(compareRef, (event) => {
    const stage = (event.target as Element | null)?.closest?.<HTMLElement>(".zoomable-image");
    if (stage) zoom.handleWheel(event, stage);
  });

  if (useChanged(entry.path)) {
    setLoadedSize(null);
    setHoldingNow(false);
    setDraggingSplit(false);
  }
  if (useChanged(effectiveMode)) {
    setHoldingNow(false);
    setDraggingSplit(false);
  }

  // Space holds the original ("Now") visible in Slider and Flip modes, ignoring form controls.
  useEffect(() => {
    if (effectiveMode === "side" || suspended) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== " " || event.repeat) return;
      if (isEditableTarget(event)) return;
      if (event.target instanceof Element && event.target.closest("button, a, video")) return;
      event.preventDefault();
      setHoldingNow(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== " ") return;
      setHoldingNow(false);
    };
    const release = () => setHoldingNow(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", release);
    };
  }, [effectiveMode, suspended]);

  const afterSrc = galleryItemMediaUrl(entry.candidate.file);
  const beforeSrc = entry.source ? galleryItemMediaUrl(entry.source.file) : null;
  const aspect = candidateStageAspect(entry, loadedSize);

  const updateSplitFromClientX = (clientX: number) => {
    const rect = slideBoxRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    setSplitX(clamp(((clientX - rect.left) / rect.width) * 100, 0, 100));
  };

  const handleSlidePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (effectiveMode === "hold") {
      setHoldingNow(true);
      return;
    }
    setDraggingSplit(true);
    updateSplitFromClientX(event.clientX);
  };

  const handleSlidePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingSplit || effectiveMode !== "slide") return;
    updateSplitFromClientX(event.clientX);
  };

  const handleSlidePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (effectiveMode === "hold") {
      setHoldingNow(false);
    }
    setDraggingSplit(false);
  };

  // Synced dual video playback for Side by side video candidates.
  const peerOf = (side: "before" | "after") =>
    players.current[side === "after" ? "before" : "after"];

  const alignPeer = (side: "before" | "after") => {
    const self = players.current[side];
    const peer = peerOf(side);
    if (!self || !peer) return;
    const target = Number.isFinite(peer.duration)
      ? Math.min(self.currentTime, peer.duration)
      : self.currentTime;
    if (Math.abs(peer.currentTime - target) > PLAYBACK_DRIFT_SECONDS) {
      peer.currentTime = target;
    }
  };

  const playPeer = (side: "before" | "after") => {
    const peer = peerOf(side);
    if (!peer) return;
    alignPeer(side);
    void peer.play().catch(() => {});
  };

  const pausePeer = (side: "before" | "after") => {
    peerOf(side)?.pause();
  };

  if (effectiveMode !== "side" && beforeSrc !== null) {
    const revealPercent = holdingNow ? 100 : effectiveMode === "hold" ? 0 : splitX;
    return (
      <div
        ref={slideBoxRef}
        className={classNames(
          "review-compare review-compare--slide",
          effectiveMode === "hold" && "review-compare--hold",
        )}
        style={{ "--ar": aspect, "--x": `${revealPercent}%` } as CSSProperties}
        onPointerDown={handleSlidePointerDown}
        onPointerMove={handleSlidePointerMove}
        onPointerUp={handleSlidePointerUp}
        onPointerCancel={handleSlidePointerUp}
      >
        <img
          src={afterSrc}
          alt={`Result ${entry.name}`}
          draggable={false}
          onLoad={(event) => {
            const img = event.currentTarget;
            setLoadedSize({ width: img.naturalWidth, height: img.naturalHeight });
          }}
        />
        <img
          className="review-compare__over"
          src={beforeSrc}
          alt={`Now ${entry.name}`}
          draggable={false}
        />
        {effectiveMode === "slide" && !holdingNow && (
          <div
            className="review-compare__divider"
            role="slider"
            tabIndex={0}
            aria-label="Comparison split"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(splitX)}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                event.stopPropagation();
                setSplitX((current) => clamp(current - 5, 0, 100));
              } else if (event.key === "ArrowRight") {
                event.preventDefault();
                event.stopPropagation();
                setSplitX((current) => clamp(current + 5, 0, 100));
              }
            }}
          />
        )}
        <span
          className={classNames(
            "review-compare__pill review-compare__pill--left",
            effectiveMode === "hold" && !holdingNow && "review-compare__pill--muted",
          )}
        >
          Now
        </span>
        <span
          className={classNames(
            "review-compare__pill review-compare__pill--right",
            holdingNow && "review-compare__pill--muted",
          )}
        >
          Result
        </span>
      </div>
    );
  }

  const renderSide = (side: "before" | "after") => {
    const src = side === "after" ? afterSrc : beforeSrc;
    const item = side === "after" ? entry.candidate : entry.source;
    const label = side === "after" ? "Result" : "Now";

    if (item && isVideo(item) && src !== null) {
      return (
        <figure key={side} className="review-compare__figure">
          <div className="review-compare__video-box" style={{ aspectRatio: aspect }}>
            <PlaybackCheckedVideo
              key={src}
              videoRef={(node) => {
                players.current[side] = node;
              }}
              className="review-compare__video"
              src={src}
              controls
              autoPlay
              muted
              playsInline
              loop
              preload="metadata"
              aria-label={`${label} ${entry.name}`}
              onPlay={() => playPeer(side)}
              onPause={() => pausePeer(side)}
              onSeeked={() => alignPeer(side)}
              onLoadedMetadata={(event) => {
                if (side !== "after") return;
                const media = event.currentTarget;
                setLoadedSize({ width: media.videoWidth, height: media.videoHeight });
              }}
            />
          </div>
          <figcaption>{label}</figcaption>
        </figure>
      );
    }

    if (src === null) {
      return (
        <figure key={side} className="review-compare__figure">
          <div className="review-compare__zoom" style={{ aspectRatio: aspect }}>
            <span className="review-compare__missing">No original left</span>
          </div>
          <figcaption>{label}</figcaption>
        </figure>
      );
    }

    return (
      <figure key={`${entry.path}:${side}`} className="review-compare__figure">
        <div
          className={classNames(
            "zoomable-image review-compare__zoom",
            zoomed && "zoomable-image--zoomed",
            panning && "zoomable-image--panning",
          )}
          style={{ aspectRatio: aspect }}
          {...zoom.pointerHandlers}
          role="button"
          tabIndex={0}
          aria-label={zoomed ? `Zoom out ${entry.name}` : `Zoom in ${entry.name}`}
          aria-pressed={zoomed}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            toggleZoom(event.currentTarget);
          }}
          ref={side === "after" ? afterPaneRef : undefined}
        >
          <div className="zoomable-image__canvas" style={canvasStyle}>
            <img
              className="zoomable-image__img"
              src={src}
              alt={`${label} ${entry.name}`}
              draggable={false}
              onLoad={(event) => {
                if (side !== "after") return;
                const img = event.currentTarget;
                setLoadedSize({ width: img.naturalWidth, height: img.naturalHeight });
              }}
            />
          </div>
        </div>
        <figcaption>{label}</figcaption>
      </figure>
    );
  };

  return (
    <div ref={compareRef} className="review-compare review-compare--side">
      {renderSide("before")}
      {renderSide("after")}
    </div>
  );
}
