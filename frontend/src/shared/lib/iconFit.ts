import type { ReactElement } from "react";
import type { LucideIcon, LucideIconData, LucideIconNode } from "lucide-react";

/** Lucide draws on a square of this many units. */
const GRID = 24;
/** Circles up to this radius are dots: their middle lands on a pixel, not their edges. */
const DOT_RADIUS = 1.2;
/** Edges closer than this many units count as one, so a thin gap is not torn open. */
const SAME_EDGE = 0.6;

type Point = [number, number];

type Segment =
  | { kind: "M"; to: Point }
  | { kind: "L"; from: Point; to: Point }
  | { kind: "C"; from: Point; c1: Point; c2: Point; to: Point }
  | { kind: "A"; from: Point; rx: number; ry: number; turn: number; flags: Point; to: Point }
  | { kind: "Z" };

type Axis = (value: number) => number;

const NUMBER = String.raw`[+-]?(?:\d*\.\d+|\d+\.?)(?:e[+-]?\d+)?`;
const COMMAND = /([a-z])([^a-z]*)/gi;
const ARGUMENTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };

/** Numbers of one path command; an arc's two flags may stand without a separator. */
function readNumbers(command: string, text: string): number[] {
  if (command !== "A") return (text.match(new RegExp(NUMBER, "gi")) ?? []).map(Number);
  const number = new RegExp(String.raw`[\s,]*(${NUMBER})`, "gy");
  const flag = /[\s,]*([01])/gy;
  const numbers: number[] = [];
  for (let at = 0; ;) {
    const place = numbers.length % 7;
    const reader = place === 3 || place === 4 ? flag : number;
    reader.lastIndex = at;
    const match = reader.exec(text);
    if (!match) return numbers;
    numbers.push(Number(match[1]));
    at = reader.lastIndex;
  }
}

/** Reads path data into absolute lines, cubic curves and arcs. */
function parsePath(data: string): Segment[] {
  const segments: Segment[] = [];
  let at: Point = [0, 0];
  let start: Point = at;
  let control: Point | null = null;
  let previous = "";

  for (const [, letter, text] of data.matchAll(COMMAND)) {
    let command = letter.toUpperCase();
    const relative = letter !== command;
    if (command === "Z") {
      segments.push({ kind: "Z" });
      at = start;
      previous = "Z";
      continue;
    }
    const numbers = readNumbers(command, text);
    const size = ARGUMENTS[command];
    for (let index = 0; size && index < numbers.length; index += size) {
      const n = numbers.slice(index, index + size);
      const from = at;
      const point = (offset: number): Point => [
        n[offset] + (relative ? from[0] : 0),
        n[offset + 1] + (relative ? from[1] : 0),
      ];
      const mirrored = (after: string): Point =>
        control && after.includes(previous)
          ? [2 * from[0] - control[0], 2 * from[1] - control[1]]
          : from;

      if (command === "M") {
        at = point(0);
        start = at;
        segments.push({ kind: "M", to: at });
        // Further pairs after a move are lines.
        previous = command;
        command = "L";
        continue;
      }
      if (command === "L") at = point(0);
      else if (command === "H") at = [n[0] + (relative ? from[0] : 0), from[1]];
      else if (command === "V") at = [from[0], n[0] + (relative ? from[1] : 0)];
      if ("LHV".includes(command)) segments.push({ kind: "L", from, to: at });

      if (command === "C" || command === "S") {
        const c1 = command === "C" ? point(0) : mirrored("CS");
        const c2 = point(command === "C" ? 2 : 0);
        at = point(command === "C" ? 4 : 2);
        control = c2;
        segments.push({ kind: "C", from, c1, c2, to: at });
      } else if (command === "Q" || command === "T") {
        const q = command === "Q" ? point(0) : mirrored("QT");
        at = point(command === "Q" ? 2 : 0);
        control = q;
        const toward = (end: Point): Point => [
          end[0] + (2 / 3) * (q[0] - end[0]),
          end[1] + (2 / 3) * (q[1] - end[1]),
        ];
        segments.push({ kind: "C", from, c1: toward(from), c2: toward(at), to: at });
      } else if (command === "A") {
        at = point(5);
        segments.push({
          kind: "A",
          from,
          rx: n[0],
          ry: n[1],
          turn: n[2],
          flags: [n[3], n[4]],
          to: at,
        });
      }
      previous = command;
    }
  }
  return segments;
}

/** Where an arc touches the box around it. */
function arcExtremes({ from, to, rx, flags }: Extract<Segment, { kind: "A" }>): {
  xs: number[];
  ys: number[];
} {
  const xs: number[] = [];
  const ys: number[] = [];
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const half = dx * dx + dy * dy;
  if (!rx || !half) return { xs, ys };
  const r = Math.max(rx, Math.sqrt(half));
  const k = (flags[0] === flags[1] ? -1 : 1) * Math.sqrt(Math.max(0, (r * r - half) / half));
  const cx = k * dy + (from[0] + to[0]) / 2;
  const cy = -k * dx + (from[1] + to[1]) / 2;
  const begin = Math.atan2(from[1] - cy, from[0] - cx);
  let sweep = Math.atan2(to[1] - cy, to[0] - cx) - begin;
  if (flags[1] && sweep < 0) sweep += 2 * Math.PI;
  if (!flags[1] && sweep > 0) sweep -= 2 * Math.PI;
  for (let quarter = -4; quarter <= 4; quarter++) {
    const angle = (quarter * Math.PI) / 2;
    const share = (angle - begin) / sweep;
    if (share < -0.001 || share > 1.001) continue;
    if (quarter % 2) ys.push(cy + r * Math.sin(angle));
    else xs.push(cx + r * Math.cos(angle));
  }
  return { xs, ys };
}

/**
 * Maps drawing units to pixels. Every edge lands on a pixel's middle, and what lies between two
 * edges moves along in proportion. The drawing's middle lands there too, which keeps symmetric
 * icons symmetric; with an even number of pixels it is the one above the middle, where the
 * capitals of a label have theirs.
 */
function axisFor(edges: number[], pixels: number): Axis {
  const scale = pixels / GRID;
  const middle = Math.ceil(pixels / 2) - 0.5;
  const snap = (value: number) => {
    const distance = (value - GRID / 2) * scale;
    const snapped = middle + Math.sign(distance) * Math.round(Math.abs(distance));
    return Math.min(pixels - 0.5, Math.max(0.5, snapped));
  };
  const anchors: Point[] = [];
  for (const edge of [...new Set(edges.map((value) => Number(value.toFixed(2))))].sort(
    (a, b) => a - b,
  )) {
    const last = anchors.at(-1);
    if (last && edge - last[0] < SAME_EDGE) continue;
    anchors.push([edge, Math.max(snap(edge), last?.[1] ?? 0)]);
  }
  if (anchors.length === 0) return (value) => middle + (value - GRID / 2) * scale;

  return (value) => {
    const [first] = anchors;
    if (value <= first[0]) return first[1] + (value - first[0]) * scale;
    for (let index = 1; index < anchors.length; index++) {
      const [a, pixelA] = anchors[index - 1];
      const [b, pixelB] = anchors[index];
      if (value <= b) return pixelA + ((value - a) / (b - a)) * (pixelB - pixelA);
    }
    const last = anchors[anchors.length - 1];
    return last[1] + (value - last[0]) * scale;
  };
}

const round = (value: number) => Number(value.toFixed(3));

interface Shape {
  tag: string;
  attributes: Record<string, unknown>;
  number: (name: string) => number;
  segments: Segment[] | null;
}

function readShape([tag, attributes]: LucideIconNode): Shape {
  const values = attributes as Record<string, unknown>;
  const number = (name: string) => Number(values[name] ?? 0);
  let segments: Segment[] | null = null;
  if (tag === "path") segments = parsePath(String(values.d));
  else if (tag === "polyline") segments = parsePath(`M${String(values.points)}`);
  else if (tag === "polygon") segments = parsePath(`M${String(values.points)}z`);
  else if (tag === "line") {
    const from: Point = [number("x1"), number("y1")];
    segments = [
      { kind: "M", to: from },
      { kind: "L", from, to: [number("x2"), number("y2")] },
    ];
  }
  return { tag, attributes: values, number, segments };
}

function collectEdges(shapes: Shape[]): { xs: number[]; ys: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const { tag, number, segments } of shapes) {
    if (tag === "rect") {
      xs.push(number("x"), number("x") + number("width"));
      ys.push(number("y"), number("y") + number("height"));
    } else if (tag === "circle" || tag === "ellipse") {
      const rx = tag === "circle" ? number("r") : number("rx");
      const ry = tag === "circle" ? number("r") : number("ry");
      const dot = rx <= DOT_RADIUS;
      xs.push(...(dot ? [number("cx")] : [number("cx") - rx, number("cx") + rx]));
      ys.push(...(dot ? [number("cy")] : [number("cy") - ry, number("cy") + ry]));
    }
    for (const segment of segments ?? []) {
      if (segment.kind === "L") {
        if (Math.abs(segment.from[0] - segment.to[0]) < 0.02) xs.push(segment.to[0]);
        if (Math.abs(segment.from[1] - segment.to[1]) < 0.02) ys.push(segment.to[1]);
      } else if (segment.kind === "A" && segment.rx > DOT_RADIUS) {
        const extremes = arcExtremes(segment);
        xs.push(...extremes.xs);
        ys.push(...extremes.ys);
      }
    }
  }
  return { xs, ys };
}

function writePath(segments: Segment[], x: Axis, y: Axis, scale: number): string {
  const point = ([px, py]: Point) => `${round(x(px))} ${round(y(py))}`;
  const stretch = (axis: Axis, a: number, b: number) =>
    Math.abs(b - a) > 0.05 ? Math.abs((axis(b) - axis(a)) / (b - a)) : scale;
  return segments
    .map((segment) => {
      if (segment.kind === "Z") return "Z";
      if (segment.kind === "C") {
        return `C${point(segment.c1)} ${point(segment.c2)} ${point(segment.to)}`;
      }
      if (segment.kind === "A") {
        const { from, to, rx, ry, turn, flags } = segment;
        const radii = [rx * stretch(x, from[0], to[0]), ry * stretch(y, from[1], to[1])];
        return `A${radii.map(round).join(" ")} ${turn} ${flags.join(" ")} ${point(to)}`;
      }
      return `${segment.kind}${point(segment.to)}`;
    })
    .join("");
}

const FITTED_TAGS = new Set(["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"]);

/**
 * Fits a line icon to a square of `pixels` screen pixels, as font hinting does for letters:
 * straight edges and the outermost points of curves land on pixel middles, so a 1 px line covers
 * one row instead of half of two. Returns null for drawings made of filled shapes.
 */
export function fitIconNodes(nodes: LucideIconNode[], pixels: number): LucideIconNode[] | null {
  if (nodes.some(([tag, attributes]) => !FITTED_TAGS.has(tag) || attributes.stroke === "none")) {
    return null;
  }
  const shapes = nodes.map(readShape);
  const { xs, ys } = collectEdges(shapes);
  const x = axisFor(xs, pixels);
  const y = axisFor(ys, pixels);
  const scale = pixels / GRID;

  return shapes.map(({ tag, attributes, number, segments }, index): LucideIconNode => {
    const { d: _d, points: _points, x1: _x1, y1: _y1, x2: _x2, y2: _y2, ...rest } = attributes;
    const key = (attributes.key as string | undefined) ?? String(index);
    if (segments) return ["path", { ...rest, key, d: writePath(segments, x, y, scale) }];
    if (tag === "rect") {
      const left = x(number("x"));
      const top = y(number("y"));
      return [
        "rect",
        {
          ...rest,
          key,
          x: round(left),
          y: round(top),
          width: round(x(number("x") + number("width")) - left),
          height: round(y(number("y") + number("height")) - top),
          rx: round(number(attributes.rx === undefined ? "ry" : "rx") * scale),
          ry: undefined,
        },
      ];
    }
    const { r: _r, ...round_ } = rest;
    const rx = tag === "circle" ? number("r") : number("rx");
    const ry = tag === "circle" ? number("r") : number("ry");
    const [cx, cy] = [number("cx"), number("cy")];
    if (rx <= DOT_RADIUS) {
      return [
        "circle",
        { ...round_, key, cx: round(x(cx)), cy: round(y(cy)), r: round(rx * scale) },
      ];
    }
    const [left, right, top, bottom] = [x(cx - rx), x(cx + rx), y(cy - ry), y(cy + ry)];
    return [
      "ellipse",
      {
        ...round_,
        key,
        cx: round((left + right) / 2),
        cy: round((top + bottom) / 2),
        rx: round((right - left) / 2),
        ry: round((bottom - top) / 2),
      },
    ];
  });
}

const originals = new WeakMap<LucideIcon, LucideIconData | null>();

/** The drawing behind a Lucide component, which only its own render function knows. */
export function iconDataOf(icon: LucideIcon): LucideIconData | null {
  const known = originals.get(icon);
  if (known !== undefined) return known;
  const { render } = icon as unknown as {
    render?: (props: object, ref: null) => ReactElement<{ icon?: LucideIconData }>;
  };
  const data = render?.({}, null).props.icon ?? null;
  originals.set(icon, data);
  return data;
}
