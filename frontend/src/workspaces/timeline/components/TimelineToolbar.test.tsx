import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import timelineCss from "@/styles/components/_video-timeline.scss?inline";
import { TimelineToolbar } from "./TimelineToolbar";

function parsePx(value: string): number {
  const trimmed = value.trim();
  if (trimmed.endsWith("rem")) return Number.parseFloat(trimmed) * 16;
  if (trimmed.endsWith("px")) return Number.parseFloat(trimmed);
  return 0;
}

function parseHorizontalSpace(value: string): number {
  const parts = value.trim().split(/\s+/);
  if (parts.length === 1) return parsePx(parts[0]) * 2;
  if (parts.length === 2 || parts.length === 3) return parsePx(parts[1]) * 2;
  return parsePx(parts[1]) + parsePx(parts[3]);
}

/** Extracts properties from top-level and active `video-timeline-tools` container rules. */
function effectiveStylesAt(css: string, containerWidth: number, selector: string) {
  const props: Record<string, string> = {};
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rulePattern = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "g");
  const record = (block: string) => {
    for (const match of block.matchAll(rulePattern)) {
      for (const declaration of match[1].split(";")) {
        const colon = declaration.indexOf(":");
        if (colon === -1) continue;
        props[declaration.slice(0, colon).trim()] = declaration.slice(colon + 1).trim();
      }
    }
  };

  // Apply base (non-container) rules first, then active `@container` blocks in source order.
  const withoutContainers = css.replace(/@container[^{]*\{[\s\S]*?\n\}/g, "");
  record(withoutContainers);

  const containerPattern =
    /@container\s+video-timeline-tools\s*\(\s*max-width:\s*(\d+)px\s*\)\s*\{([\s\S]*?)\n\}/g;
  for (const match of css.matchAll(containerPattern)) {
    const maxWidth = Number(match[1]);
    if (containerWidth <= maxWidth) record(match[2]);
  }
  return props;
}

function renderToolbar() {
  return render(
    <TimelineToolbar
      commands={{
        split: vi.fn<() => void>(),
        duplicate: vi.fn<() => void>(),
        remove: vi.fn<() => void>(),
        closeGap: vi.fn<() => void>(),
        addTitle: vi.fn<() => void>(),
        addMarker: vi.fn<() => void>(),
      }}
      tool="select"
      onTool={vi.fn<() => void>()}
      edges="trim"
      onEdges={vi.fn<() => void>()}
      canUndo
      canRedo
      onUndo={vi.fn<() => void>()}
      onRedo={vi.fn<() => void>()}
      hasClips
      hasSelection
      hasRange={false}
      onAddTrack={vi.fn<() => void>()}
      snapping
      onSnapping={vi.fn<() => void>()}
      laneSize="medium"
      onLaneSize={vi.fn<() => void>()}
      pxPerSecond={100}
      onZoom={vi.fn<() => void>()}
      onFit={vi.fn<() => void>()}
    />,
  );
}

/**
 * Estimates the toolbar's horizontal footprint at `width` (when named-tool labels are collapsed,
 * <= 1060px) from the rendered child count and the active CSS spacing rules. Fixed intrinsic
 * widths match Chromium's layout of the icon buttons (30px), Tool segmented control (93px),
 * "Edges" label (35px), and Trim/Ripple/Roll segmented control (152px).
 */
function toolbarFootprintAt(toolbar: HTMLElement, width: number): number {
  const toolbarStyle = effectiveStylesAt(timelineCss, width, ".video-timeline__toolbar");
  const dividerStyle = effectiveStylesAt(timelineCss, width, ".video-timeline__divider");
  const edgesStyle = effectiveStylesAt(timelineCss, width, ".video-timeline__edges");
  const edgesLabelStyle = effectiveStylesAt(timelineCss, width, ".video-timeline__edges-label");
  const zoomStyle = effectiveStylesAt(timelineCss, width, ".video-timeline__zoom");

  const childCount = toolbar.children.length;
  const dividerCount = toolbar.querySelectorAll(":scope > .video-timeline__divider").length;
  // ToolButton and NamedTool wrap in `.tooltip`; menus wrap in `.video-timeline__menu`.
  const iconButtonCount = toolbar.querySelectorAll(
    ":scope > .tooltip, :scope > .video-timeline__menu",
  ).length;
  expect(iconButtonCount).toBe(12);

  const padding = parseHorizontalSpace(toolbarStyle.padding ?? "0");
  const gaps = (childCount - 1) * parsePx(toolbarStyle.gap ?? "0");
  const dividers = dividerCount * (1 + parseHorizontalSpace(dividerStyle.margin ?? "0"));
  const buttons = iconButtonCount * 30;
  const toolSegmented = 93;
  const showEdgesLabel = edgesLabelStyle.display !== "none";
  const edges =
    parsePx(edgesStyle["margin-left"] ?? "0") +
    (showEdgesLabel ? 35 + parsePx(edgesStyle.gap ?? "0") : 0) +
    152;
  const zoom = zoomStyle.width === "auto" ? 52 : parsePx(zoomStyle.width ?? "0");

  return padding + gaps + dividers + buttons + toolSegmented + edges + zoom;
}

describe("TimelineToolbar", () => {
  it("fits all toolbar controls inside 900px without clipping the fit button", () => {
    renderToolbar();
    const toolbar = screen.getByRole("toolbar", { name: "Timeline tools" });
    expect(screen.getByRole("button", { name: "Show the whole project" })).toBeInTheDocument();

    const widthAt900 = toolbarFootprintAt(toolbar, 900);
    expect(widthAt900).toBeLessThanOrEqual(900);
  });

  it("fits all toolbar controls across the 801px-900px narrow band too", () => {
    renderToolbar();
    const toolbar = screen.getByRole("toolbar", { name: "Timeline tools" });

    expect(toolbarFootprintAt(toolbar, 880)).toBeLessThanOrEqual(880);
    expect(toolbarFootprintAt(toolbar, 850)).toBeLessThanOrEqual(850);
    expect(toolbarFootprintAt(toolbar, 800)).toBeLessThanOrEqual(800);
  });

  it("keeps desktop spacing untouched at 944px and 1104px", () => {
    renderToolbar();
    const at944 = effectiveStylesAt(timelineCss, 944, ".video-timeline__toolbar");
    const at1104 = effectiveStylesAt(timelineCss, 1104, ".video-timeline__toolbar");
    expect(at944.gap).toBe("0.1875rem");
    expect(at944.padding).toBe("0 0.5rem");
    expect(at1104.gap).toBe("0.1875rem");
    expect(at1104.padding).toBe("0 0.5rem");
  });
});
