import type { CSSProperties, Ref } from "react";
import { isAudio, isVideo } from "@/entities/asset/model/itemKind";
import { applyRememberedSound, rememberSound } from "@/features/editing/video/videoSound";
import { MediaStage, type MediaStageClasses } from "@/features/viewer/MediaStage";
import { classNames } from "@/shared/lib/classNames";
import type { StudioTake } from "@/shared/types";

const CLASSES: MediaStageClasses = {
  audioRoot: "studio-stage__sound",
  waveform: "studio-stage__wave",
  audioPlayer: "studio-stage__player",
  videoRoot: "studio-stage__clip",
  video: "studio-stage__media",
  imageZoom: "studio-stage__still",
  image: "studio-stage__media",
};

interface TakeStageProps {
  take: StudioTake;
  videoRef?: Ref<HTMLVideoElement>;
  /** Stands beside another take: a picture is only as large as itself then. */
  paired?: boolean;
  /** Plays without its sound, as the other one is heard. */
  silent?: boolean;
  /** Off where something else starts it over. */
  loop?: boolean;
}

/** A take as large as there is room, to zoom into, play or listen to. */
export function TakeStage({
  take,
  videoRef,
  paired = false,
  silent = false,
  loop = true,
}: TakeStageProps) {
  const { width, height } = take.item.file;
  // A picture on its own gets all the room, which it needs once it is zoomed into.
  const fitted = paired ? !isAudio(take.item) : isVideo(take.item);
  const aspect = width && height ? width / height : 16 / 9;
  return (
    <div
      className={classNames("studio-stage", fitted && "studio-stage--fitted")}
      style={{ "--aspect": aspect } as CSSProperties}
    >
      <MediaStage
        key={take.id}
        item={take.item}
        classes={CLASSES}
        video={{
          ref: videoRef,
          loop,
          usePlaybackCheck: true,
          onLoadedMetadata: silent
            ? undefined
            : (event) => applyRememberedSound(event.currentTarget),
          onVolumeChange: silent ? undefined : (event) => rememberSound(event.currentTarget),
        }}
      />
    </div>
  );
}
