import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useEnginePlaying } from "@/features/videoEditor/hooks/usePlayhead";
import { meterFraction, toDecibels } from "@/features/videoEditor/lib/meter";
import type { PreviewEngine } from "@/features/videoEditor/lib/previewEngine";
import { percent } from "@/features/videoEditor/lib/sliderUnits";
import type { Track } from "@/features/videoEditor/lib/timeline";
import { usePopupMenu } from "@/shared/hooks/usePopupMenu";
import {
  iconChevronDown,
  iconChevronRight,
  iconChevronUp,
  iconEllipsis,
  iconEye,
  iconEyeOff,
  iconFoldVertical,
  iconLock,
  iconMic,
  iconPencil,
  iconTrash2,
  iconUnfoldVertical,
  iconUnlink,
} from "@/shared/icons";
import { classNames } from "@/shared/lib/classNames";
import { Icon } from "@/shared/ui/Icon";
import { IconButton } from "@/shared/ui/IconButton";
import { Menu, MenuItem, MenuSeparator } from "@/shared/ui/Menu";
import { Slider } from "@/shared/ui/Slider";
import { Tooltip } from "@/shared/ui/Tooltip";

interface TrackHeaderProps {
  track: Track;
  engine: PreviewEngine;
  height: number;
  /** The first audio track draws the line between picture and sound. */
  divided: boolean;
  /** Only an empty track can be removed. */
  empty: boolean;
  /** Room for the level under the name, which low and folded tracks lack. */
  level: boolean;
  onUpdate: (patch: Partial<Track>, final: boolean) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  /** A press beside the controls, which drags the track to another place. */
  onDrag: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** A track's name and switches; what is not as usual shows, the rest is in its menu. */
export function TrackHeader({
  track,
  engine,
  height,
  divided,
  empty,
  level,
  onUpdate,
  onMove,
  onRemove,
  onDrag,
}: TrackHeaderProps) {
  const [name, setName] = useState<string | null>(null);
  const { name: title } = track;
  const update = (patch: Partial<Track>) => onUpdate(patch, true);
  return (
    // Pointer only: the menu moves the track by keyboard.
    <div
      className={classNames(
        "video-timeline__header",
        divided && "video-timeline__header--divided",
        (track.hidden || track.muted) && "video-timeline__header--quiet",
      )}
      style={{ height }}
      onPointerDown={(event) => {
        const control = (event.target as Element).closest("button, input, label");
        if (!control) onDrag(event);
      }}
    >
      <div className="video-timeline__header-row">
        <IconButton
          icon={track.collapsed ? iconChevronRight : iconChevronDown}
          label={track.collapsed ? `Unfold ${title}` : `Fold ${title}`}
          tooltip={track.collapsed ? "Unfold" : "Fold to names"}
          size="2xs"
          variant="ghost"
          className="video-timeline__fold"
          aria-expanded={!track.collapsed}
          onClick={() => update({ collapsed: !track.collapsed })}
        />
        {name === null ? (
          <Tooltip content={title} whenTruncated>
            <span className="video-timeline__track-name" onDoubleClick={() => setName(title)}>
              {title}
            </span>
          </Tooltip>
        ) : (
          <input
            className="video-timeline__name-input"
            value={name}
            maxLength={40}
            aria-label={`Name of ${title}`}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              const trimmed = name.trim();
              if (trimmed && trimmed !== title) update({ name: trimmed });
              setName(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") {
                event.stopPropagation();
                setName(null);
              }
            }}
          />
        )}
        {track.speech && (
          <Tooltip content="Speech: other tracks get quieter while it sounds">
            <span className="video-timeline__flag" role="img" aria-label="Speech">
              <Icon icon={iconMic} />
            </span>
          </Tooltip>
        )}
        {!track.sync_lock && (
          <Tooltip content="Stays put in ripple edits on other tracks">
            <span className="video-timeline__flag" role="img" aria-label="Sync lock off">
              <Icon icon={iconUnlink} />
            </span>
          </Tooltip>
        )}
        {track.locked && (
          <IconButton
            icon={iconLock}
            label={`Unlock ${title}`}
            tooltip="Unlock"
            size="2xs"
            variant="ghost"
            className="video-timeline__flag video-timeline__flag--locked"
            onClick={() => update({ locked: false })}
          />
        )}
        <span className="video-timeline__header-room" />
        {track.kind === "video" ? (
          <IconButton
            icon={track.hidden ? iconEyeOff : iconEye}
            label={track.hidden ? `Show ${title}` : `Hide ${title}`}
            tooltip={track.hidden ? "Show" : "Hide"}
            size="2xs"
            variant="ghost"
            pressed={track.hidden}
            className="video-timeline__switch video-timeline__switch--off"
            onClick={() => update({ hidden: !track.hidden })}
          />
        ) : (
          <>
            <Tooltip content={track.muted ? "Unmute" : "Mute"}>
              <button
                type="button"
                className="video-timeline__switch video-timeline__switch--off"
                aria-label={`Mute ${title}`}
                aria-pressed={track.muted}
                onClick={() => update({ muted: !track.muted })}
              >
                M
              </button>
            </Tooltip>
            <Tooltip content={track.solo ? "Hear every track again" : "Solo: hear only this"}>
              <button
                type="button"
                className="video-timeline__switch video-timeline__switch--solo"
                aria-label={`Solo ${title}`}
                aria-pressed={track.solo}
                onClick={() => update({ solo: !track.solo })}
              >
                S
              </button>
            </Tooltip>
          </>
        )}
        <TrackMenu
          track={track}
          empty={empty}
          onRename={() => setName(title)}
          onUpdate={update}
          onMove={onMove}
          onRemove={onRemove}
        />
      </div>
      {level && <TrackLevel track={track} engine={engine} onUpdate={onUpdate} />}
    </div>
  );
}

/** The track's level to set, over a bar of how loud it is right now. */
function TrackLevel({
  track,
  engine,
  onUpdate,
}: Pick<TrackHeaderProps, "track" | "engine" | "onUpdate">) {
  const { playing } = useEnginePlaying(engine);
  const barRef = useRef<HTMLSpanElement>(null);
  const { id, name } = track;

  useEffect(() => {
    if (!playing) return;
    const bar = barRef.current;
    let frame = 0;
    const tick = () => {
      const peak = engine.readTrackMeter(id);
      const level = peak === null ? 0 : meterFraction(toDecibels(peak));
      bar?.style.setProperty("--level", level.toFixed(3));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      bar?.style.setProperty("--level", "0");
    };
  }, [engine, id, playing]);

  const settle = (event: { currentTarget: HTMLInputElement }) => {
    const gain = Number(event.currentTarget.value);
    onUpdate({ gain }, true);
  };
  return (
    <div className="video-timeline__level">
      <span ref={barRef} className="video-timeline__level-bar" aria-hidden="true" />
      <Tooltip content={`Level: ${percent.format(track.gain)}. Double-click for 100%.`}>
        <Slider
          size="sm"
          min={0}
          max={2}
          step={0.01}
          value={track.gain}
          aria-label={`Level of ${name}`}
          aria-valuetext={percent.format(track.gain)}
          onChange={(event) => onUpdate({ gain: Number(event.target.value) }, false)}
          onPointerUp={settle}
          onKeyUp={settle}
          onDoubleClick={() => onUpdate({ gain: 1 }, true)}
        />
      </Tooltip>
    </div>
  );
}

function TrackMenu({
  track,
  empty,
  onRename,
  onUpdate,
  onMove,
  onRemove,
}: {
  track: Track;
  empty: boolean;
  onRename: () => void;
  onUpdate: (patch: Partial<Track>) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}) {
  const menu = usePopupMenu();
  const pick = (action: () => void) => () => {
    menu.close();
    action();
  };
  return (
    <div ref={menu.rootRef} className="video-timeline__menu">
      <IconButton
        icon={iconEllipsis}
        label={`${track.name} options`}
        tooltip="Track options"
        size="2xs"
        variant="ghost"
        className="video-timeline__more"
        {...menu.triggerProps}
      />
      <Menu
        menu={menu}
        label={`${track.name} options`}
        placement="bottom-end"
        className="video-editor__menu-wide"
      >
        <MenuItem icon={iconPencil} label="Rename" onSelect={pick(onRename)} />
        <MenuItem
          icon={track.collapsed ? iconUnfoldVertical : iconFoldVertical}
          label={track.collapsed ? "Unfold" : "Fold to names"}
          onSelect={pick(() => onUpdate({ collapsed: !track.collapsed }))}
        />
        <MenuSeparator />
        <MenuItem
          kind="checkbox"
          checked={track.locked}
          label="Locked"
          description="No edit changes its clips"
          onSelect={pick(() => onUpdate({ locked: !track.locked }))}
        />
        <MenuItem
          kind="checkbox"
          checked={track.sync_lock}
          label="Sync lock"
          description="Moves along with ripple edits on other tracks"
          onSelect={pick(() => onUpdate({ sync_lock: !track.sync_lock }))}
        />
        {track.kind === "audio" && (
          <MenuItem
            kind="checkbox"
            checked={track.speech}
            label="Speech"
            description="Other tracks get quieter while it sounds"
            onSelect={pick(() => onUpdate({ speech: !track.speech }))}
          />
        )}
        <MenuSeparator />
        <MenuItem icon={iconChevronUp} label="Move up" onSelect={pick(() => onMove(-1))} />
        <MenuItem icon={iconChevronDown} label="Move down" onSelect={pick(() => onMove(1))} />
        <MenuItem
          icon={iconTrash2}
          label="Remove track"
          description={empty ? undefined : "Only an empty track can be removed"}
          tone="danger"
          disabled={!empty}
          onSelect={pick(onRemove)}
        />
      </Menu>
    </div>
  );
}
