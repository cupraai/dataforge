import { useEffect, useState } from "react";
import { titleImageUrl } from "@/features/videoEditor/api/videoProjects";
import type { VideoProjectTitle } from "@/shared/types";

/** Where a title's letters reach from its anchor, as fractions of the canvas. */
export interface TitleBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The server draws the text for measuring at this height; the box scales with the canvas. */
const MEASURE_HEIGHT = 270;
/** Letters fainter than this are the soft edge of an outline. */
const VISIBLE_ALPHA = 24;
/** The side of the text its anchor sits on. */
const ANCHOR = { left: 0, center: 0.5, right: 1 } as const;

const measured = new Map<string, TitleBox>();

/** The text alone, anchored so that all of it fits wherever the title itself is. */
function measureUrl(title: VideoProjectTitle, aspect: number): string {
  return titleImageUrl(
    { ...title, x: ANCHOR[title.align], y: 0.5, color: "#ffffff", outline_color: "#000000" },
    Math.max(16, Math.round(MEASURE_HEIGHT * aspect)),
    MEASURE_HEIGHT,
  );
}

/** The box around what is drawn in RGBA ``data``, in pixels; null when it is empty. */
export function drawnBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): TitleBox | null {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] < VISIBLE_ALPHA) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  return right < 0 ? null : { left, top, right: right + 1, bottom: bottom + 1 };
}

function measure(image: HTMLImageElement, align: VideoProjectTitle["align"]): TitleBox | null {
  const { naturalWidth: width, naturalHeight: height } = image;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || width === 0 || height === 0) return null;
  context.drawImage(image, 0, 0);
  const box = drawnBounds(context.getImageData(0, 0, width, height).data, width, height);
  return (
    box && {
      left: box.left / width - ANCHOR[align],
      right: box.right / width - ANCHOR[align],
      top: box.top / height - 0.5,
      bottom: box.bottom / height - 0.5,
    }
  );
}

/** From the letters' usual proportions, until the drawn text has been measured. */
function estimate(title: VideoProjectTitle, aspect: number): TitleBox {
  const lines = title.text.trimEnd().split("\n");
  const width = (Math.max(1, ...lines.map((line) => line.length)) * title.size * 0.52) / aspect;
  const height = lines.length * title.size * 1.2;
  return {
    left: -width * ANCHOR[title.align],
    right: width * (1 - ANCHOR[title.align]),
    top: -height / 2,
    bottom: height / 2,
  };
}

/** The title's box as far as it is known now. */
export function titleBox(title: VideoProjectTitle, aspect: number): TitleBox {
  return measured.get(measureUrl(title, aspect)) ?? estimate(title, aspect);
}

/** The title's box, measured from the text as the server draws it. */
export function useTitleBox(title: VideoProjectTitle, aspect: number): TitleBox {
  const url = measureUrl(title, aspect);
  const { align } = title;
  const [, setMeasured] = useState("");
  useEffect(() => {
    if (measured.has(url)) return;
    let live = true;
    const image = new Image();
    image.onload = () => {
      const box = measure(image, align);
      if (box) measured.set(url, box);
      if (live) setMeasured(url);
    };
    image.src = url;
    return () => {
      live = false;
    };
  }, [align, url]);
  return titleBox(title, aspect);
}
