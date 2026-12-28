import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { isAudio, isVideo } from "@/entities/asset/model/itemKind";
import { galleryItemMediaUrl, galleryItemWaveformUrl } from "@/entities/asset/model/thumbnail";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import { previewVolume } from "@/features/editing/video/videoSound";
import { useLatestRef } from "@/shared/hooks/useLatestRef";
import { iconPause, iconPlay, iconVolume2, iconVolumeX, iconX } from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import type { StudioTake } from "@/shared/types";
import { DialogShell } from "@/shared/ui/DialogShell";
import { IconButton } from "@/shared/ui/IconButton";

/** How long a picture stays; clips and sounds play for as long as they are. */
const STILL_SECONDS = 3;

/** A prompt's take on show, as one shot of the story. */
export interface Shot {
  promptId: string;
  /** "4. The key" */
  label: string;
  take: StudioTake;
}

interface StoryPlayerProps {
  shots: readonly Shot[];
  onClose: () => void;
}

/** Plays the takes on show one after the other, over the whole window. */
export function StoryPlayer({ shots: given, onClose }: StoryPlayerProps) {
  // A take that lands meanwhile does not change what is being played.
  const [shots] = useState(given);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const fillRef = useRef<HTMLElement>(null);
  const seenRef = useRef(0);
  const last = at === shots.length - 1;

  const goTo = (index: number) => {
    seenRef.current = 0;
    if (index === at && mediaRef.current) mediaRef.current.currentTime = 0;
    setAt(index);
  };
  const next = () => {
    if (last) setPlaying(false);
    else goTo(at + 1);
  };
  const toggle = () => {
    const over = last && !playing && (mediaRef.current?.ended ?? seenRef.current >= STILL_SECONDS);
    if (over) goTo(0);
    setPlaying(!playing);
  };
  const nextRef = useLatestRef(next);

  // Starts and stops what is on, moves its bar, and counts how long a picture has been there.
  useEffect(() => {
    const media = mediaRef.current;
    if (media) media.volume = previewVolume.get();
    if (!playing) {
      media?.pause();
      return;
    }
    void Promise.resolve(media?.play()).catch(() => undefined);
    let before = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      if (!media) seenRef.current += (now - before) / 1000;
      before = now;
      const share = media
        ? media.currentTime / (media.duration || Number.POSITIVE_INFINITY)
        : seenRef.current / STILL_SECONDS;
      fillRef.current?.style.setProperty("--share", `${Math.min(1, share) * 100}%`);
      if (!media && share >= 1) nextRef.current();
      else frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [at, nextRef, playing]);

  const onKeyDown = (event: KeyboardEvent) => {
    const steps: Record<string, () => void> = {
      " ": toggle,
      ArrowLeft: () => goTo(Math.max(0, at - 1)),
      ArrowRight: () => {
        if (!last) goTo(at + 1);
      },
      Home: () => goTo(0),
      End: () => goTo(shots.length - 1),
    };
    const step = steps[event.key];
    const onButton = event.target instanceof HTMLElement && event.target.closest("button");
    if (!step || (event.key === " " && onButton)) return;
    event.preventDefault();
    step();
  };

  const shot = shots[at];
  return (
    <DialogShell block="studio-player" label="Story" onClose={onClose} onKeyDown={onKeyDown}>
      <div className="studio-player__screen">
        {/* The one after it loads behind it, so that it starts without a gap. */}
        {shots.slice(at, at + 2).map((entry, index) => (
          <Playing
            key={entry.promptId}
            take={entry.take}
            label={entry.label}
            muted={muted}
            mediaRef={index === 0 ? mediaRef : undefined}
            onEnded={next}
          />
        ))}
      </div>
      {/* oxlint-disable-next-line
          jsx-a11y/no-static-element-interactions
          -- keeps a click from taking the focus, and with it the space bar */}
      <div className="studio-player__bar" onMouseDown={(event) => event.preventDefault()}>
        <IconButton
          icon={playing ? iconPause : iconPlay}
          label={playing ? "Pause" : "Play"}
          variant="ghost"
          tooltip={false}
          onClick={toggle}
        />
        <b>{shot.label}</b>
        <div className="studio-player__shots">
          {shots.map(({ promptId, label }, index) => (
            <button
              key={promptId}
              type="button"
              aria-label={label}
              aria-current={index === at || undefined}
              className={classNames(index < at && "studio-player__seen")}
              onClick={() => goTo(index)}
            >
              <i ref={index === at ? fillRef : undefined} />
            </button>
          ))}
        </div>
        <IconButton
          icon={muted ? iconVolumeX : iconVolume2}
          label={muted ? "Turn the sound on" : "Turn the sound off"}
          variant="ghost"
          tooltip={false}
          onClick={() => setMuted(!muted)}
        />
        <IconButton icon={iconX} label="Close" variant="ghost" tooltip={false} onClick={onClose} />
      </div>
    </DialogShell>
  );
}

interface PlayingProps {
  take: StudioTake;
  label: string;
  muted: boolean;
  /** Set on the one that is on; without it, it only loads. */
  mediaRef: { current: HTMLMediaElement | null } | undefined;
  onEnded: () => void;
}

function Playing({ take: { item }, label, muted, mediaRef, onEnded }: PlayingProps) {
  const on = mediaRef !== undefined;
  const className = classNames("studio-player__shot", !on && "studio-player__shot--next");
  const src = galleryItemMediaUrl(item.file);
  // A file that cannot be played is passed over.
  const media = {
    src,
    muted,
    preload: "auto",
    onEnded: on ? onEnded : undefined,
    onError: on ? onEnded : undefined,
  } as const;
  const hold = (element: HTMLMediaElement | null) => {
    if (mediaRef) mediaRef.current = element;
  };
  if (isVideo(item)) {
    return (
      <video {...media} ref={hold} className={className} aria-label={label} playsInline>
        <track kind="captions" />
      </video>
    );
  }
  if (isAudio(item)) {
    return (
      <div className={className}>
        <AudioWaveform src={galleryItemWaveformUrl(item.file)} className="studio-player__wave" />
        <audio {...media} ref={hold} aria-label={label} />
      </div>
    );
  }
  return <img className={className} src={src} alt={label} />;
}
