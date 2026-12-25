import { useEffect, useRef, type CSSProperties } from "react";
import { thumbnailUrl } from "@/features/gallery/api/media";
import { filmstripUrl, waveformUrl } from "@/features/videoEditor/api/videoProjects";
import { canvasToken, useCanvasTheme } from "@/features/videoEditor/hooks/useCanvasTheme";
import { fadeLevel, type Fades } from "@/features/videoEditor/lib/composition";
import { clipValueAt } from "@/features/videoEditor/lib/keyframes";
import {
  clipTiles,
  tileSeconds,
  type MediaTile,
  type TileLevel,
} from "@/features/videoEditor/lib/mediaTiles";
import type { SourceLocation } from "@/features/videoEditor/lib/previewEngine";
import type { Clip, TimeRange } from "@/features/videoEditor/lib/timeline";

/** A video tile holds this many frames, each about half as wide again as it is high. */
const FRAMES_PER_TILE = 8;
const FRAME_SHAPE = 1.5;
/** A frame every 1/32 s at the finest; a closer zoom stretches them. */
const FINEST_FRAME_SECONDS = 1 / 32;
/** Two sizes of frames, so a change of the track height fetches at most one more. */
const FRAME_HEIGHTS = { low: 48, high: 96 };
const LOW_FRAMES_UP_TO_PX = 60;

const WAVEFORM_TILE_PX = 512;
const WAVEFORM_LEVEL: TileLevel = { tilePx: WAVEFORM_TILE_PX, minSeconds: 1 / 32 };
/** One picture height for every track height: it is drawn to a canvas, which scales it. */
const WAVEFORM_HEIGHT = 128;
/** Where the volume changes along the clip, the sound is drawn in strips this wide. */
const VOLUME_STEP_PX = 3;

export interface ClipPictureProps {
  clip: Clip;
  location: SourceLocation;
  pxPerSecond: number;
  /** The zoom the pictures' level of detail follows, settled after a zoom. */
  levelPx: number;
  /** Timeline seconds in view, and a margin either side; pictures are fetched for these. */
  view: TimeRange;
  sourceDuration: number | null;
  /** The clip's height in pixels. */
  height: number;
  /** Seconds the clip's sound crosses over with its neighbors. */
  crossIn: number;
  crossOut: number;
}

/** The take's frames or sound in tiles in view; a closer zoom asks for finer tiles. */
export function ClipPicture(props: ClipPictureProps) {
  const { clip, location } = props;
  if (clip.kind === "video") return <Filmstrip {...props} />;
  if (clip.kind === "audio") return <Waveform {...props} />;
  if (clip.kind !== "image") return null;
  return (
    <span
      className="video-timeline__film video-timeline__film--still"
      style={
        {
          "--film": `url("${thumbnailUrl(location.path, 200, location.version)}")`,
        } as CSSProperties
      }
      aria-hidden="true"
    />
  );
}

function Filmstrip({
  clip,
  location,
  pxPerSecond,
  levelPx,
  view,
  sourceDuration,
  height,
}: ClipPictureProps) {
  const frameHeight = height <= LOW_FRAMES_UP_TO_PX ? FRAME_HEIGHTS.low : FRAME_HEIGHTS.high;
  // Either size has twice the pixels on a dense screen.
  const density = (window.devicePixelRatio || 1) > 1 ? 2 : 1;
  const level: TileLevel = {
    tilePx: FRAMES_PER_TILE * frameHeight * FRAME_SHAPE,
    minSeconds: FRAMES_PER_TILE * FINEST_FRAME_SECONDS,
  };
  const span = tileSeconds(levelPx, clip.speed, level);
  return clipTiles(clip, view, pxPerSecond, levelPx, level, sourceDuration).map((tile) => {
    // The file's last tile is shorter, and holds as many frames as fit its share.
    const count = Math.max(1, Math.round((FRAMES_PER_TILE * (tile.end - tile.start)) / span));
    const { path, version } = location;
    const fetched = frameHeight * density;
    const url = filmstripUrl(path, tile.start, tile.end, count, fetched, version);
    return (
      <span
        key={tile.start}
        className="video-timeline__film"
        style={
          {
            left: tile.left,
            width: tile.width,
            "--film": `url("${url}")`,
            "--frames": count,
          } as CSSProperties
        }
        aria-hidden="true"
      />
    );
  });
}

function Waveform(props: ClipPictureProps) {
  const { clip, view, pxPerSecond, levelPx, sourceDuration } = props;
  const theme = useCanvasTheme();
  const span = tileSeconds(levelPx, clip.speed, WAVEFORM_LEVEL);
  return clipTiles(clip, view, pxPerSecond, levelPx, WAVEFORM_LEVEL, sourceDuration).map((tile) => (
    <WaveformTile key={tile.start} {...props} tile={tile} span={span} theme={theme} />
  ));
}

/** One stretch of sound, drawn as loud as it will be: volume, keyframes and fades are in it. */
function WaveformTile({
  clip,
  location,
  tile,
  span,
  height,
  crossIn,
  crossOut,
  pxPerSecond,
  theme,
}: ClipPictureProps & { tile: MediaTile; span: number; theme: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const density = Math.min(2, window.devicePixelRatio || 1);
  // Fetched as wide as a tile is ever drawn, so it only shrinks; the last one is shorter.
  const share = (tile.end - tile.start) / span;
  const fetched = Math.max(1, Math.round(WAVEFORM_TILE_PX * Math.SQRT2 * density * share));
  const url = waveformUrl(
    location.path,
    tile.start,
    tile.end - tile.start,
    fetched,
    WAVEFORM_HEIGHT,
    location.version,
  );
  const width = Math.max(1, Math.round(tile.width * density));
  const drawnHeight = Math.max(1, Math.round(height * density));

  useEffect(() => {
    let live = true;
    const image = new Image();
    image.onload = () => {
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (!live || !canvas || !context) return;
      canvas.width = width;
      canvas.height = drawnHeight;
      const fades: Fades = {
        fadeIn: new Map([[clip.id, crossIn]]),
        fadeOut: new Map([[clip.id, crossOut]]),
      };
      // The server's picture grows with the root of the level, so the volume does too.
      const scaleAt = (x: number) => {
        const time = clip.start + tile.left / pxPerSecond + x / density / pxPerSecond;
        return Math.sqrt(clipValueAt(clip, "gain", time) * fadeLevel(clip, time, fades));
      };
      const step = Math.max(1, Math.round(VOLUME_STEP_PX * density));
      const scaleX = image.naturalWidth / width;
      for (let x = 0; x < width; x += step) {
        const wide = Math.min(step, width - x);
        const tall = Math.max(1, drawnHeight * scaleAt(x + wide / 2));
        const top = (drawnHeight - tall) / 2;
        context.drawImage(
          image,
          x * scaleX,
          0,
          wide * scaleX,
          image.naturalHeight,
          x,
          top,
          wide,
          tall,
        );
      }
      context.globalCompositeOperation = "source-in";
      context.fillStyle = canvasToken(canvas, "--clip-audio");
      context.fillRect(0, 0, width, drawnHeight);
    };
    image.src = url;
    return () => {
      live = false;
    };
  }, [clip, crossIn, crossOut, density, drawnHeight, pxPerSecond, theme, tile.left, url, width]);

  return (
    <canvas
      ref={canvasRef}
      className="video-timeline__wave"
      style={{ left: tile.left, width: tile.width }}
      aria-hidden="true"
    />
  );
}
