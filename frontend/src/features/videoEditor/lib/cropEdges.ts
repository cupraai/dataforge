import type { Clip } from "./timeline";

/** The narrowest a crop may leave the picture, as a fraction of each side. */
const MIN_CROP = 0.05;

export type CropEdge = "left" | "right" | "top" | "bottom";
type Crop = NonNullable<Clip["crop"]>;

const WHOLE: Crop = { x: 0, y: 0, width: 1, height: 1 };
const OPPOSITE: Record<CropEdge, CropEdge> = {
  left: "right",
  right: "left",
  top: "bottom",
  bottom: "top",
};

const rounded = (fraction: number) => Number(fraction.toFixed(6));

export function cropOf(clip: Clip): Crop {
  return clip.crop ?? WHOLE;
}

/** How much of the picture is cut off at each side, as fractions of it. */
export function cropEdges({ x, y, width, height }: Crop): Record<CropEdge, number> {
  return {
    left: x,
    right: rounded(1 - x - width),
    top: y,
    bottom: rounded(1 - y - height),
  };
}

/** One edge moved to ``value``, stopping just short of the opposite one. */
export function withCropEdge(crop: Crop, edge: CropEdge, value: number): Crop {
  const edges = cropEdges(crop);
  const next = { ...edges, [edge]: Math.min(value, 1 - MIN_CROP - edges[OPPOSITE[edge]]) };
  return {
    x: rounded(next.left),
    y: rounded(next.top),
    width: rounded(1 - next.left - next.right),
    height: rounded(1 - next.top - next.bottom),
  };
}

/** The clip's crop as the project keeps it: none at all for the whole picture. */
export function cropPatch(crop: Crop): Pick<Clip, "crop"> {
  const whole = crop.x === 0 && crop.y === 0 && crop.width === 1 && crop.height === 1;
  return { crop: whole ? null : crop };
}
