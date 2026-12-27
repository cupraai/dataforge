import type { AdjustTool } from "./colorAdjust";

export interface AdjustToolEntry {
  id: AdjustTool;
  label: string;
}

/** The color settings in the order every editor shows them. */
export const ADJUST_GROUPS: ReadonlyArray<{
  label: string;
  tools: readonly AdjustToolEntry[];
}> = [
  {
    label: "Light",
    tools: [
      { id: "exposure", label: "Exposure" },
      { id: "brilliance", label: "Brilliance" },
      { id: "highlights", label: "Highlights" },
      { id: "shadows", label: "Shadows" },
      { id: "contrast", label: "Contrast" },
      { id: "brightness", label: "Brightness" },
      { id: "black_point", label: "Black point" },
      { id: "white_point", label: "White point" },
    ],
  },
  {
    label: "Color",
    tools: [
      { id: "saturation", label: "Saturation" },
      { id: "vibrance", label: "Vibrance" },
      { id: "warmth", label: "Warmth" },
      { id: "tint", label: "Tint" },
      { id: "hue", label: "Hue" },
    ],
  },
  {
    label: "Detail",
    tools: [
      { id: "definition", label: "Definition" },
      { id: "noise_reduction", label: "Noise reduction" },
    ],
  },
];
