import { formatTimecode } from "@/entities/edit/timecode";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { AudioWaveform } from "@/entities/asset/ui/AudioWaveform";
import { isAudioName } from "@/entities/asset/model/itemKind";
import { galleryItemMediaUrl, galleryItemWaveformUrl } from "@/entities/asset/model/thumbnail";
import type { ReplacePolicy } from "@/workspaces/timeline/lib/assembly";
import { seconds } from "@/entities/edit/sliderUnits";
import {
  WHOLE_SOURCE,
  type SourceRange,
  type SourceTransport,
} from "@/workspaces/timeline/lib/sourceMonitor";
import { snapToFrame } from "@/workspaces/timeline/lib/timeline";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconChevronDown,
  iconInsert,
  iconPause,
  iconPlay,
  iconPlus,
  iconReplace,
  iconStepBack,
  iconStepForward,
  iconX,
} from "@/shared/icons";
import { SHORTCUTS, type ShortcutDefinition } from "@/shared/lib/shortcuts";
import type { GalleryItem } from "@/shared/types";
import { Button } from "@/shared/ui/Button";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem } from "@/shared/ui/Menu";
import { Tooltip } from "@/shared/ui/Tooltip";
import { SourceStrip } from "./SourceStrip";
import { ToolButton } from "./ToolButton";

interface SourceMonitorProps {
  item: GalleryItem;
  range: SourceRange;
  onRange: (range: SourceRange) => void;
  onAdd: () => void;
  /** Places the marked part at the playhead and moves everything after it later. */
  onInsert: () => void;
  /** Puts the marked part in place of the selected clip. */
  onReplace: (policy: ReplacePolicy) => void;
  /** The clip a replacement would take the place of; null when none can be replaced. */
  replaceLabel: string | null;
  frameRate: number;
  transportRef: Ref<SourceTransport | null>;
}

/** One file played on its own, with the part of it to use marked on its strip. */
export function SourceMonitor({
  item,
  range,
  onRange,
  onAdd,
  onInsert,
  onReplace,
  replaceLabel,
  frameRate,
  transportRef,
}: SourceMonitorProps) {
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const url = galleryItemMediaUrl(item.file);
  const audio = isAudioName(item.file.name);
  const timed = item.file.media_type === "video" || audio;
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [mediaDuration, setMediaDuration] = useState<number | null>(item.file.duration ?? null);
  const duration = mediaDuration ?? 0;

  // Reads the clock every frame while playing, so the line moves smoothly, not at 4 Hz.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      setTime(mediaRef.current?.currentTime ?? 0);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const seek = useCallback(
    (at: number) => {
      const media = mediaRef.current;
      if (!media) return;
      const next = Math.min(Math.max(0, at), media.duration || duration || 0);
      media.currentTime = next;
      setTime(next);
    },
    [duration],
  );
  const current = useCallback(
    () => snapToFrame(mediaRef.current?.currentTime ?? 0, frameRate),
    [frameRate],
  );
  const toggle = useCallback(() => {
    const media = mediaRef.current;
    if (!media) return;
    if (media.paused) void media.play().catch(() => undefined);
    else media.pause();
  }, []);
  const step = useCallback(
    (frames: number) => {
      mediaRef.current?.pause();
      seek(snapToFrame(current() + frames / frameRate, frameRate));
    },
    [current, frameRate, seek],
  );
  const markIn = useCallback(() => {
    const at = current();
    onRange({ start: at, end: range.end !== null && range.end > at ? range.end : null });
  }, [current, onRange, range.end]);
  const markOut = useCallback(() => {
    const at = current();
    onRange({ start: range.start < at ? range.start : 0, end: at });
  }, [current, onRange, range.start]);

  useImperativeHandle<SourceTransport | null, SourceTransport | null>(
    transportRef,
    () =>
      timed
        ? {
            toggle,
            step,
            seekToEdge: (edge) => seek(edge === "start" ? 0 : duration),
            markIn,
            markOut,
          }
        : null,
    [duration, markIn, markOut, seek, step, timed, toggle],
  );

  const mediaEvents = {
    onPlay: () => setPlaying(true),
    onPause: () => {
      setPlaying(false);
      setTime(mediaRef.current?.currentTime ?? 0);
    },
    onEnded: () => setPlaying(false),
    onSeeked: () => setTime(mediaRef.current?.currentTime ?? 0),
    onTimeUpdate: () => {
      if (!playing) setTime(mediaRef.current?.currentTime ?? 0);
    },
    onLoadedMetadata: () => {
      const loaded = mediaRef.current?.duration;
      if (loaded && Number.isFinite(loaded)) setMediaDuration(loaded);
    },
  };
  const marked = range.start > 0 || range.end !== null;

  return (
    <>
      <div className="video-editor__stage">
        <div className="video-editor__viewport">
          {item.file.media_type === "video" ? (
            <video
              ref={mediaRef}
              className="video-editor__source"
              src={url}
              preload="auto"
              onClick={toggle}
              {...mediaEvents}
            />
          ) : audio ? (
            <div className="video-editor__source-audio">
              <AudioWaveform
                src={galleryItemWaveformUrl(item.file)}
                className="video-editor__source-waveform"
              />
              <span
                className="video-editor__source-audio-head"
                style={{ left: `${duration > 0 ? (time / duration) * 100 : 0}%` }}
                aria-hidden="true"
              />
              <audio ref={mediaRef} src={url} preload="auto" {...mediaEvents} />
            </div>
          ) : (
            <img className="video-editor__source" src={url} alt={item.file.name} />
          )}
        </div>
      </div>
      <div className="video-editor__strip-row">
        {timed ? (
          <SourceStrip
            item={item}
            audio={audio}
            duration={duration}
            time={time}
            frameRate={frameRate}
            range={range}
            onRange={onRange}
            onSeek={seek}
          />
        ) : (
          // Holds the strip's height, so the picture does not jump from a video to a still.
          <div className="video-editor__strip" />
        )}
      </div>
      <div className="video-editor__transport video-editor__transport--source">
        <div className="video-editor__transport-start">
          {timed ? (
            <>
              <span className="video-editor__now">{formatTimecode(time, frameRate)}</span>
              <Tooltip content="The marked part" placement="top">
                <span className="video-editor__total">
                  {seconds.format(Math.max(0, (range.end ?? duration) - range.start))}
                </span>
              </Tooltip>
              <IconButton
                icon={iconX}
                label="Use the whole file"
                tooltipPlacement="top"
                disabled={!marked}
                size="sm"
                variant="ghost"
                onClick={() => onRange(WHOLE_SOURCE)}
              />
            </>
          ) : (
            <span className="video-editor__total">Still picture</span>
          )}
        </div>
        <div className="video-editor__transport-buttons">
          {timed && (
            <>
              <MarkButton label="Mark in" shortcut={SHORTCUTS.editorMarkIn} onClick={markIn}>
                In
              </MarkButton>
              <ToolButton
                icon={iconStepBack}
                label="Previous frame"
                shortcut={SHORTCUTS.editorStepBack}
                className="video-editor__tool--step"
                onClick={() => step(-1)}
              />
              <IconButton
                icon={playing ? iconPause : iconPlay}
                label={playing ? "Pause source" : "Play source"}
                shortcut={SHORTCUTS.editorPlayPause}
                tooltipPlacement="top"
                className="video-editor__play"
                onClick={toggle}
              />
              <ToolButton
                icon={iconStepForward}
                label="Next frame"
                shortcut={SHORTCUTS.editorStepForward}
                className="video-editor__tool--step"
                onClick={() => step(1)}
              />
              <MarkButton label="Mark out" shortcut={SHORTCUTS.editorMarkOut} onClick={markOut}>
                Out
              </MarkButton>
            </>
          )}
        </div>
        <div className="video-editor__transport-end">
          <ReplaceMenu clip={replaceLabel} onReplace={onReplace} />
          <Tooltip content="At the playhead; what follows moves along" placement="top">
            <Button
              icon={iconInsert}
              aria-label="Insert"
              className="video-editor__source-action"
              onClick={onInsert}
            >
              <span className="video-editor__action-label">Insert</span>
            </Button>
          </Tooltip>
          <Tooltip content="At the playhead, on the first free track" placement="top">
            <Button icon={iconPlus} variant="primary" onClick={onAdd}>
              Add
            </Button>
          </Tooltip>
        </div>
      </div>
    </>
  );
}

/** Two ways to put the marked part in a clip's place, which differ in what gives way. */
function ReplaceMenu({
  clip,
  onReplace,
}: {
  clip: string | null;
  onReplace: (policy: ReplacePolicy) => void;
}) {
  const menu = usePopupMenu();
  const pick = (policy: ReplacePolicy) => () => {
    menu.close();
    onReplace(policy);
  };
  return (
    <div ref={menu.rootRef} className="video-timeline__menu">
      <Tooltip
        content={clip ? `Put this in place of ${clip}` : "Select the clip to replace"}
        placement="top"
      >
        <Button
          icon={iconReplace}
          iconEnd={iconChevronDown}
          aria-label="Replace"
          className="video-editor__source-action"
          disabled={clip === null}
          {...menu.triggerProps}
        >
          <span className="video-editor__action-label">Replace</span>
        </Button>
      </Tooltip>
      <Menu menu={menu} label="Replace" placement="top-end" className="video-editor__menu-wide">
        <MenuItem
          label="Keep the speed"
          description="A shorter take leaves a gap"
          onSelect={pick("keep-speed")}
        />
        <MenuItem
          label="Fill the clip exactly"
          description="Changes the speed, 0.25× to 4×"
          onSelect={pick("fit-to-fill")}
        />
      </Menu>
    </div>
  );
}

/** "In" and "Out" read better than any icon; the tooltip names the key. */
function MarkButton({
  label,
  shortcut,
  onClick,
  children,
}: {
  label: string;
  shortcut: ShortcutDefinition;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={`${label} at this frame`} shortcut={shortcut} placement="top">
      <Button size="sm" className="video-editor__mark" aria-label={label} onClick={onClick}>
        {children}
      </Button>
    </Tooltip>
  );
}
