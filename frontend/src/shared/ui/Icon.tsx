import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import type { LucideIcon, LucideIconData } from "lucide-react";
import { classNames } from "@/shared/lib/classNames";
import { fitIconNodes, iconDataOf } from "@/shared/lib/iconFit";

interface IconProps {
  icon: LucideIcon;
  className?: string;
  spin?: boolean;
}

/** `$icon-size-base`, the size most icons have, so most need only one render. */
const COMMON_SIZE = 16;
/** Drawn for its own grid, and its styles animate those paths. */
const DRAWN_TO_SIZE = new Set(["anvil-buddy"]);

const fitted = new WeakMap<LucideIcon, Map<number, LucideIconData | null>>();

function fittedData(icon: LucideIcon, pixels: number): LucideIconData | null {
  let sizes = fitted.get(icon);
  if (!sizes) fitted.set(icon, (sizes = new Map()));
  const known = sizes.get(pixels);
  if (known !== undefined) return known;
  const data = iconDataOf(icon);
  const nodes =
    data && !DRAWN_TO_SIZE.has(data.name ?? "") ? fitIconNodes(data.node, pixels) : null;
  const result =
    data && nodes ? { name: data.name, aliases: data.aliases, node: nodes, size: pixels } : null;
  sizes.set(pixels, result);
  return result;
}

/**
 * A line icon, sized by the stylesheet and drawn for exactly the screen pixels it covers, so its
 * straight lines are sharp at any size and display scaling.
 */
export function Icon({ icon, className, spin }: IconProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState(COMMON_SIZE);
  const classes = classNames(className, spin && "app-icon--spin");

  useLayoutEffect(() => {
    // Zero without a layout, as in tests and hidden panels.
    const shown = svg.current?.clientWidth;
    if (shown) setSize(shown);
  }, [classes, icon]);

  const data = fittedData(icon, Math.max(8, Math.round(size * (window.devicePixelRatio || 1))));
  const Drawing = icon as ComponentType<Record<string, unknown>>;
  return (
    <Drawing
      ref={svg}
      className={classes || undefined}
      aria-hidden
      strokeWidth={2}
      {...(data && { icon: data })}
    />
  );
}
