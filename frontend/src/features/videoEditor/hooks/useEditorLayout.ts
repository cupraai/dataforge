import { useEffect, useState, type CSSProperties } from "react";
import { CLIP_TAB_LABELS, type ClipTab } from "@/features/videoEditor/lib/clipTabs";
import { LANE_SIZES, type LaneSize } from "@/features/videoEditor/lib/lanes";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";
import { readStoredJson, writeStored } from "@/shared/lib/storage";

const LAYOUT_KEY = "video-editor-layout";

export type MediaView = "grid" | "list";
/** The inspector's tabs while no clip is chosen. */
export type ProjectTab = "mix" | "markers";

interface Layout {
  browser: number;
  inspector: number;
  /** Null until it is dragged: the usual height, which fits five tracks. */
  timeline: number | null;
  browserOpen: boolean;
  inspectorOpen: boolean;
  mediaView: MediaView;
  guides: boolean;
  laneSize: LaneSize;
  clipTab: ClipTab;
  projectTab: ProjectTab;
}

type PaneSize = "browser" | "inspector" | "timeline";
type Panel = "browser" | "inspector";

const DEFAULT_LAYOUT: Layout = {
  browser: 264,
  inspector: 336,
  timeline: null,
  browserOpen: true,
  inspectorOpen: true,
  mediaView: "grid",
  guides: false,
  laneSize: "medium",
  clipTab: "clip",
  projectTab: "mix",
};

/** Each pane's size range, in pixels. */
const SIZE_LIMITS: Record<PaneSize, readonly [low: number, high: number]> = {
  browser: [200, 480],
  inspector: [290, 480],
  timeline: [180, 680],
};

/** Room for the tools, the ruler and five tracks; a low window keeps more for the picture. */
const USUAL_TIMELINE_PX = 322;
const USUAL_TIMELINE_SHARE = 0.46;

/** Below this the panels lie over the picture, one at a time. */
const NARROW_QUERY = "(max-width: 1099px)";

function within(size: number, [low, high]: readonly [number, number]): number {
  return Math.min(high, Math.max(low, size));
}

function parseLayout(value: unknown): Layout | null {
  if (!value || typeof value !== "object") return null;
  const stored = value as Partial<Layout>;
  const size = <Fallback>(key: PaneSize, fallback: Fallback): number | Fallback => {
    const saved = stored[key];
    return typeof saved === "number" ? within(saved, SIZE_LIMITS[key]) : fallback;
  };
  return {
    browser: size("browser", DEFAULT_LAYOUT.browser),
    inspector: size("inspector", DEFAULT_LAYOUT.inspector),
    timeline: size("timeline", null),
    browserOpen: stored.browserOpen !== false,
    inspectorOpen: stored.inspectorOpen !== false,
    mediaView: stored.mediaView === "list" ? "list" : "grid",
    guides: stored.guides === true,
    laneSize: LANE_SIZES.find(({ value: id }) => id === stored.laneSize)?.value ?? "medium",
    clipTab:
      stored.clipTab && stored.clipTab in CLIP_TAB_LABELS ? stored.clipTab : DEFAULT_LAYOUT.clipTab,
    projectTab: stored.projectTab === "markers" ? "markers" : "mix",
  };
}

/** The editor's pane sizes, open panels and tabs, remembered across sessions. */
export function useEditorLayout() {
  const [layout, setLayout] = useState<Layout>(() =>
    readStoredJson(LAYOUT_KEY, parseLayout, DEFAULT_LAYOUT),
  );
  useEffect(() => writeStored(LAYOUT_KEY, JSON.stringify(layout)), [layout]);
  const narrow = useMediaQuery(NARROW_QUERY);
  // A narrow window starts on the picture, whatever is open in a wide one.
  const [overlay, setOverlay] = useState<Panel | null>(null);

  const update = (patch: Partial<Layout>) => setLayout((current) => ({ ...current, ...patch }));
  const shown = (panel: Panel) =>
    narrow ? overlay === panel : panel === "browser" ? layout.browserOpen : layout.inspectorOpen;
  const show = (panel: Panel, open: boolean) => {
    if (narrow) setOverlay(open ? panel : null);
    else update(panel === "browser" ? { browserOpen: open } : { inspectorOpen: open });
  };

  return {
    layout,
    narrow,
    browserShown: shown("browser"),
    inspectorShown: shown("inspector"),
    show,
    toggle: (panel: Panel) => show(panel, !shown(panel)),
    gridStyle: {
      "--browser-width": `${layout.browser}px`,
      "--inspector-width": `${layout.inspector}px`,
      "--timeline-height":
        layout.timeline === null
          ? `min(${USUAL_TIMELINE_PX}px, ${USUAL_TIMELINE_SHARE * 100}vh)`
          : `${layout.timeline}px`,
    } as CSSProperties,
    update,
    /** Grows the pane by `change` pixels, within its range. */
    resize: (key: PaneSize, change: number) =>
      setLayout((current) => {
        const usual = Math.min(USUAL_TIMELINE_PX, window.innerHeight * USUAL_TIMELINE_SHARE);
        const size = within((current[key] ?? usual) + change, SIZE_LIMITS[key]);
        return { ...current, [key]: size };
      }),
    reset: (key: PaneSize) => update({ [key]: DEFAULT_LAYOUT[key] }),
  };
}
