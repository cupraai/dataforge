import { useEffect, useState } from "react";
import { thumbnailUrl } from "@/features/gallery/api/media";
import {
  EMPTY_SAMPLE,
  readColorSample,
  useColorSample,
  type ColorSample,
} from "@/features/gallery/hooks/useColorSample";
import { filmstripUrl } from "@/features/videoEditor/api/videoProjects";
import type { PreviewEngine, SourceLocation } from "@/features/videoEditor/lib/previewEngine";
import type { Clip } from "@/features/videoEditor/lib/timeline";

/** Counting a picture again this often keeps up with playback and leaves it smooth. */
const SAMPLE_INTERVAL_MS = 250;
const PICTURE_HEIGHT = 96;

/** The file's picture where the clip starts, for a clip the monitor does not show now. */
function startPictureUrl(clip: Clip, location: SourceLocation): string {
  if (clip.kind === "image") return thumbnailUrl(location.path, 200, location.version);
  const from = clip.source_in;
  const to = from + clip.duration * clip.speed;
  return filmstripUrl(location.path, from, to, 1, PICTURE_HEIGHT, location.version);
}

/** The clip's picture before its colors, small: as shown at the playhead, or else at its start. */
export function useClipSample(
  engine: PreviewEngine,
  clip: Clip,
  location: SourceLocation | undefined,
): ColorSample {
  const [live, setLive] = useState<{ clipId: string; sample: ColorSample } | null>(null);
  const shown = live?.clipId === clip.id ? live.sample : null;

  useEffect(() => {
    let last = 0;
    let timer = 0;
    const read = () => {
      last = performance.now();
      const picture = engine.sourcePicture(clip.id);
      if (!picture) return;
      const { source, sourceWidth, sourceHeight } = picture;
      const sample = readColorSample(source, sourceWidth, sourceHeight);
      if (sample.pixels) setLive({ clipId: clip.id, sample });
    };
    const onDraw = () => {
      window.clearTimeout(timer);
      const wait = SAMPLE_INTERVAL_MS - (performance.now() - last);
      if (wait <= 0) read();
      else timer = window.setTimeout(read, wait);
    };
    onDraw();
    const unsubscribe = engine.subscribeDraw(onDraw);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [clip.id, engine]);

  const usable = location !== undefined && !location.missing;
  const atStart = useColorSample({
    imageSrc: usable ? startPictureUrl(clip, location) : undefined,
    active: usable && !shown,
  });
  return usable ? (shown ?? atStart) : EMPTY_SAMPLE;
}
