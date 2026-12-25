import { useEffect, useRef, useState, type RefObject } from "react";
import { canvasToken } from "@/features/videoEditor/hooks/useCanvasTheme";
import {
  HISTOGRAM_BINS,
  measureFrame,
  WAVEFORM_ROWS,
  type FrameScopes,
} from "@/features/videoEditor/lib/scopes";

/** How often the scopes read the monitor; enough to follow playback without costing it. */
const READ_MS = 200;
/** The picture is read at most this wide; the scopes have fewer columns than that anyway. */
const SAMPLE_WIDTH = 256;
const WAVEFORM_COLUMNS = 128;

/** Waveform, histogram and lost blacks and whites of the picture, which stands beside it. */
export function PreviewScopes({ source }: { source: RefObject<HTMLCanvasElement | null> }) {
  const waveformRef = useRef<HTMLCanvasElement>(null);
  const histogramRef = useRef<HTMLCanvasElement>(null);
  const [reading, setReading] = useState<{ crushed: number; clipped: number } | null>(null);
  const [unreadable, setUnreadable] = useState(false);

  useEffect(() => {
    const sample = document.createElement("canvas");
    const read = () => {
      const canvas = source.current;
      if (!canvas || canvas.width === 0 || canvas.height === 0) return;
      const width = Math.min(SAMPLE_WIDTH, canvas.width);
      const height = Math.max(1, Math.round((width * canvas.height) / canvas.width));
      sample.width = width;
      sample.height = height;
      const context = sample.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      let scopes: FrameScopes;
      try {
        context.drawImage(canvas, 0, 0, width, height);
        const pixels = context.getImageData(0, 0, width, height);
        scopes = measureFrame(pixels.data, width, height, WAVEFORM_COLUMNS);
      } catch {
        setUnreadable(true);
        return;
      }
      setUnreadable(false);
      if (waveformRef.current) drawWaveform(waveformRef.current, scopes);
      if (histogramRef.current) drawHistogram(histogramRef.current, scopes);
      setReading((current) =>
        current?.crushed === scopes.crushed && current.clipped === scopes.clipped
          ? current
          : { crushed: scopes.crushed, clipped: scopes.clipped },
      );
    };
    read();
    const timer = window.setInterval(read, READ_MS);
    return () => window.clearInterval(timer);
  }, [source]);

  const percent = (value: number) =>
    value > 0 && value < 0.01 ? "<1%" : `${Math.round(value * 100)}%`;
  return (
    <aside className="video-editor__scopes" aria-label="Scopes">
      {unreadable ? (
        <p className="video-editor__scopes-note">The scopes cannot read this picture.</p>
      ) : (
        <>
          <figure className="video-editor__scope">
            <figcaption>Light, left to right</figcaption>
            <canvas
              ref={waveformRef}
              width={WAVEFORM_COLUMNS}
              height={WAVEFORM_ROWS}
              aria-label="Luma waveform"
            />
          </figure>
          <figure className="video-editor__scope">
            <figcaption>Levels</figcaption>
            <canvas
              ref={histogramRef}
              width={HISTOGRAM_BINS}
              height={WAVEFORM_ROWS}
              aria-label="RGB histogram"
            />
          </figure>
          <dl className="video-editor__scope-facts">
            <dt>Pure black</dt>
            <dd>{reading ? percent(reading.crushed) : "-"}</dd>
            <dt>Pure white</dt>
            <dd>{reading ? percent(reading.clipped) : "-"}</dd>
          </dl>
        </>
      )}
    </aside>
  );
}

/** Each cell lights by how many pixels of its column sit at its level, on a log scale. */
function drawWaveform(canvas: HTMLCanvasElement, scopes: FrameScopes) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { columns, waveform } = scopes;
  const peak = Math.log1p(Math.max(1, ...waveform));
  context.clearRect(0, 0, columns, WAVEFORM_ROWS);
  context.fillStyle = canvasToken(canvas, "--text");
  for (let row = 0; row < WAVEFORM_ROWS; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const count = waveform[row * columns + column];
      if (count === 0) continue;
      context.globalAlpha = Math.min(1, 0.25 + Math.log1p(count) / peak);
      context.fillRect(column, row, 1, 1);
    }
  }
  context.globalAlpha = 1;
}

/** The three channels drawn over one another, each showing through the others. */
function drawHistogram(canvas: HTMLCanvasElement, scopes: FrameScopes) {
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, HISTOGRAM_BINS, WAVEFORM_ROWS);
  const channels: [Uint32Array, string][] = [
    [scopes.red, "--ch-r"],
    [scopes.green, "--ch-g"],
    [scopes.blue, "--ch-b"],
  ];
  const peak = Math.max(1, ...scopes.red, ...scopes.green, ...scopes.blue);
  context.globalAlpha = 0.5;
  for (const [bins, name] of channels) {
    context.fillStyle = canvasToken(canvas, name);
    bins.forEach((count, bin) => {
      const height = Math.round((Math.sqrt(count) / Math.sqrt(peak)) * WAVEFORM_ROWS);
      if (height > 0) context.fillRect(bin, WAVEFORM_ROWS - height, 1, height);
    });
  }
  context.globalAlpha = 1;
}
