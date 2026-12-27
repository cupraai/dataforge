import { useState } from "react";
import type { ReferenceFrame } from "@/features/videoEditor/components/ReferenceWipe";

/** Fitted to the panel, or a number of screen pixels for each of the project's. */
export type PictureZoom = "fit" | 1 | 2;

/** How the timeline's picture is looked at; it lasts while a file is shown in between. */
export interface MonitorView {
  zoom: PictureZoom;
  scopes: boolean;
  /** Plays the marked range, or the whole project, over and over. */
  repeat: boolean;
  reference: ReferenceFrame | null;
  /** Only the picture and what plays it, over the rest of the editor. */
  full: boolean;
  /** The selected clip's whole file, with its crop drawn on it. */
  cropping: boolean;
}

export function useMonitorView() {
  const [view, setView] = useState<MonitorView>({
    zoom: "fit",
    scopes: false,
    repeat: false,
    reference: null,
    full: false,
    cropping: false,
  });
  return {
    view,
    update: (patch: Partial<MonitorView>) => setView((current) => ({ ...current, ...patch })),
  };
}
