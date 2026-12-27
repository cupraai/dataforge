/**
 * The anvil buddy as pixels: its art, its colors and the small stage its plays draw on. A play is a
 * pure function of its tick, and every position a whole art pixel, so nothing ever blurs.
 */

export const TICK_MS = 80;
/** The art's own box, in art pixels: (0, 0) is its top left corner. */
export const ART = { w: 24, h: 18 };
/** The stage reaches past the art on every side, so a play has room for props. */
export const STAGE = { x: -28, y: -22, w: 80, h: 48 };
/** The row the feet stand on. */
export const FLOOR = 16;

/** Each key of a drawing and its `--anvil-buddy-*` token in styles/tokens/_root.scss. */
export const COLOR_TOKENS = {
  // The buddy: ink, then the steel from the polished face down to the feet.
  o: "ink",
  s: "shine",
  a: "band-1",
  b: "band-2",
  c: "band-3",
  d: "band-4",
  // The same steel warmed up and red-hot.
  s1: "warm-shine",
  a1: "warm-1",
  b1: "warm-2",
  c1: "warm-3",
  d1: "warm-4",
  s2: "hot-shine",
  a2: "hot-1",
  b2: "hot-2",
  c2: "hot-3",
  d2: "hot-4",
  // Expressions and effects.
  w: "glint",
  p: "blush",
  h: "heart",
  y: "spark",
  z: "spark-core",
  u: "dust",
  m: "note",
  M: "mint",
  // Props; a capital is the shaded side.
  r: "red",
  R: "red-shade",
  n: "wood",
  N: "wood-shade",
  t: "cream",
  T: "cream-shade",
  g: "iron",
  G: "iron-shade",
  k: "iron-dark",
  e: "green",
  E: "green-shade",
  v: "violet",
  V: "violet-shade",
  l: "paper",
  L: "paper-shade",
  f: "flame",
  i: "sky",
  I: "sky-shade",
  j: "ginger",
  J: "ginger-shade",
  x: "gold",
  X: "gold-shade",
} as const;

export type ColorKey = keyof typeof COLOR_TOKENS;
/** Rows of pixels; each letter is a color key, "." is empty. */
export type PixelRows = readonly string[];
export type Point = readonly [x: number, y: number];
type Placed = readonly [x: number, y: number, rows: PixelRows];

/** The rows of a drawing written as an indented template string. */
export function art(text: string): string[] {
  const rows = text.split("\n").filter((row) => row.trim());
  const indent = Math.min(...rows.map((row) => row.search(/\S/)));
  return rows.map((row) => row.slice(indent).trimEnd());
}

/** A square drawing turned a quarter clockwise. */
export function turn(rows: PixelRows): string[] {
  return rows.map((_, x) => rows.map((_, y) => rows[rows.length - 1 - y][x]).join(""));
}

const HEAD = art(`
  ...oooooooooooooooooooo.
  .oossssssssssssssssssso.
  oaaaaaaaaaaaaaaaaaaaaaao
  .ooaaaaaaaaaaaaaaaaaaaao
  ...oooaaaaaaaaaaaaaaaaao
  ......ooaaaaaaaaaaaaaaao
  ........obbbbbbbbbbbbbbo
  ........obbbbbbbbbbbbbbo
  ........obbbbbbbbbbbbbbo
  ........obbbbbbbbbbbbbbo
  ........ooooccccccccooo.
`);
const HEAD_Y = 1;
// The head is drawn over the neck, so a squash lowers it and a stretch shows more neck.
const NECK = "............occcccco....";
const BASE_Y = 11;
const BASE = [NECK, NECK, "...........occcccccco..."];
const FEET = {
  stand: ["..........oddddddddddo..", "..........oddddooddddo..", "..........ooooo..ooooo.."],
  left: ["..........oddddddddddo..", "..........oooooooddddo..", ".................ooooo.."],
  right: ["..........oddddddddddo..", "..........oddddooooooo..", "..........ooooo........."],
  air: ["..........oddddddddddo..", "..........ooooo..ooooo.."],
};
// Rows a pancake head loses and columns it repeats, so its outline stays whole.
const FLAT_LOST = [2, 7, 8];
const FLAT_TWICE = [4, 5, 15, 16];
const FLAT_HEAD = HEAD.filter((_, y) => !FLAT_LOST.includes(y)).map((row) =>
  row
    .split("")
    .map((key, x) => (FLAT_TWICE.includes(x) ? key + key : key))
    .join(""),
);

// Where each expression sits on the resting head.
const EYES = {
  open: [11, 5, ["woo....woo", "ooo....ooo", "ooo....ooo", "ooo....ooo"]],
  closed: [11, 7, ["ooo....ooo"]],
  half: [11, 7, ["ooo....ooo", "ooo....ooo"]],
  squint: [11, 4, ["o........o", ".o......o.", "..o....o..", ".o......o.", "o........o"]],
  happy: [10, 5, ["..o......o..", ".o.o....o.o.", "o...o..o...o"]],
  wink: [11, 5, ["woo.......", "ooo.......", "ooo....ooo", "ooo......."]],
  wide: [11, 4, ["wwo....wwo", "wwo....wwo", "ooo....ooo", "ooo....ooo", "oow....oow"]],
  tall: [11, 4, ["woo....woo", "ooo....ooo", "ooo....ooo", "ooo....ooo", "ooo....ooo"]],
  shiny: [10, 4, [".ooo....ooo.", "owwoo..owwoo", "owwoo..owwoo", "oooow..oooow", ".ooo....ooo."]],
  dizzy: [10, 4, [".ooo....ooo.", "o...o..o...o", "o.o.o..o.o.o", "o.oo...o.oo.", "o......o...."]],
  dizzier: [
    10,
    4,
    ["ooooo..ooooo", "o......o....", "o.oo...o.oo.", "o..o...o..o.", ".oo.....oo.."],
  ],
} satisfies Record<string, Placed>;
const BROWS = {
  worry: [11, 3, ["..o....o..", "oo......oo"]],
  firm: [11, 3, ["oo......oo", "..o....o.."]],
} satisfies Record<string, Placed>;
const BLUSH: Placed = [9, 9, ["pp..........pp"]];

const SPARK = [".y.", "yzy", ".y."];
const BIG_SPARK = ["..y..", "..z..", "yzwzy", "..z..", "..y.."];
// The sparks of a blow to the head: where each starts and which way it flies.
const BLOW_SPARKS: readonly (readonly [Point, PixelRows, Point])[] = [
  [[9, -3], SPARK, [-2, -1]],
  [[15, -2], ["z"], [0, -2]],
  [[19, -3], SPARK, [2, -1]],
  [[23, 0], ["z"], [2, 0]],
  [[5, -1], ["z"], [-2, 0]],
];

/** What the buddy does on one tick; everything left out is at rest. */
export interface Pose {
  x?: number;
  y?: number;
  /** Lowers the head (+) or stretches the neck (-). */
  head?: number;
  /** Leans the head sideways. */
  hx?: number;
  look?: Point;
  eyes?: keyof typeof EYES;
  brows?: keyof typeof BROWS | null;
  blush?: boolean;
  /** Turned around. */
  flip?: boolean;
  /** How hot the steel of a row is: 0 cold, 1 warm, 2 red-hot. */
  heat?: (row: number) => 0 | 1 | 2;
  /** Light falling on the steel, from 0 to 1. */
  flash?: number;
  feet?: keyof typeof FEET;
  /** Squashed flat as a pancake. */
  flatten?: boolean;
  /** Drawings worn on the resting head. */
  hats?: readonly Placed[];
  /** The column of a slanted light that slides over the head. */
  glint?: number | null;
}

/** One picture of 80×48 art pixels, drawn anew on every tick. */
export class Stage {
  readonly pixels: (ColorKey | null)[] = new Array(STAGE.w * STAGE.h).fill(null);
  /** How much white light lies on each pixel. */
  readonly light: number[] = new Array(STAGE.w * STAGE.h).fill(0);
  /** Nothing is drawn below this row, so a prop can rise out of the ground. */
  floor: number | null = null;

  clear(): void {
    this.pixels.fill(null);
    this.light.fill(0);
    this.floor = null;
  }

  dot(x: number, y: number, key: ColorKey | null, light = 0): void {
    const [column, row] = [Math.round(x) - STAGE.x, Math.round(y) - STAGE.y];
    if (column < 0 || row < 0 || column >= STAGE.w || row >= STAGE.h) return;
    if (this.floor !== null && Math.round(y) > this.floor) return;
    this.pixels[row * STAGE.w + column] = key;
    this.light[row * STAGE.w + column] = light;
  }

  /** Thins out the outer pixels, so nothing ends at a hard edge in open space. */
  dissolve(): void {
    const order = [
      [0, 8, 2, 10],
      [12, 4, 14, 6],
      [3, 11, 1, 9],
      [15, 7, 13, 5],
    ];
    this.pixels.forEach((key, index) => {
      if (key === null) return;
      const [x, y] = [index % STAGE.w, Math.floor(index / STAGE.w)];
      const depth = Math.min(x, STAGE.w - 1 - x, y * 1.4);
      if (depth < 6 && (order[y % 4][x % 4] + 0.5) / 16 > (depth + 0.5) / 6) {
        this.pixels[index] = null;
      }
    });
  }

  art(
    rows: PixelRows,
    x: number,
    y: number,
    { flip = false, map = {} }: { flip?: boolean; map?: Partial<Record<string, ColorKey>> } = {},
  ): void {
    const width = Math.max(...rows.map((row) => row.length));
    rows.forEach((row, dy) =>
      row.split("").forEach((key, dx) => {
        if (key === ".") return;
        this.dot(x + (flip ? width - 1 - dx : dx), y + dy, map[key] ?? (key as ColorKey));
      }),
    );
  }

  rect(x: number, y: number, w: number, h: number, key: ColorKey): void {
    for (let dy = 0; dy < h; dy += 1) {
      for (let dx = 0; dx < w; dx += 1) this.dot(x + dx, y + dy, key);
    }
  }

  /** An outlined box with its corners taken off. */
  box(x: number, y: number, w: number, h: number, key: ColorKey): void {
    this.rect(x + 1, y, w - 2, h, "o");
    this.rect(x, y + 1, w, h - 2, "o");
    this.rect(x + 1, y + 1, w - 2, h - 2, key);
  }

  line(x0: number, y0: number, x1: number, y1: number, key: ColorKey): void {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= n; i += 1) {
      this.dot(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, key);
    }
  }

  /** The pixels between two radii. */
  ring(cx: number, cy: number, inner: number, outer: number, key: ColorKey): void {
    for (let y = Math.floor(cy - outer); y <= cy + outer; y += 1) {
      for (let x = Math.floor(cx - outer); x <= cx + outer; x += 1) {
        const radius = Math.hypot(x - cx, y - cy);
        if (radius >= inner && radius <= outer) this.dot(x, y, key);
      }
    }
  }

  buddy({
    x = 0,
    y = 0,
    head = 0,
    hx = 0,
    look = [0, 0],
    eyes = "open",
    brows = null,
    blush = false,
    flip = false,
    heat = () => 0,
    flash = 0,
    feet = "stand",
    flatten = false,
    hats = [],
    glint = null,
  }: Pose = {}): void {
    const put = (px: number, py: number, key: ColorKey, light = 0) =>
      this.dot((flip ? ART.w - 1 - px : px) + x, py + y, key, light);
    const paint = (rows: PixelRows, ax: number, ay: number) =>
      rows.forEach((row, dy) =>
        row.split("").forEach((key, dx) => {
          if (key !== ".") put(ax + dx, ay + dy, key as ColorKey);
        }),
      );
    // The steel takes on heat and light; its outline does not.
    const paintSteel = (rows: PixelRows, ax: number, ay: number) =>
      rows.forEach((row, dy) => {
        const level = heat(ay + dy);
        row.split("").forEach((key, dx) => {
          if (key === ".") return;
          if (key === "o") put(ax + dx, ay + dy, key);
          else put(ax + dx, ay + dy, (level ? `${key}${level}` : key) as ColorKey, flash);
        });
      });

    paintSteel([...BASE, ...FEET[feet]], 0, BASE_Y);
    for (let up = 2; up <= -head; up += 1) paintSteel([NECK], 0, BASE_Y + 1 - up);
    const top = head + (flatten ? FLAT_LOST.length : 0);
    paintSteel(flatten ? FLAT_HEAD : HEAD, hx - (flatten ? 2 : 0), HEAD_Y + top);
    if (glint !== null) {
      // Under the eyes and never on the outline.
      HEAD.forEach((row, dy) => {
        const from = glint + Math.floor((10 - dy) / 2);
        (["s", "w", "w"] as const).forEach((key, i) => {
          const under = row[from + i] ?? ".";
          if (under !== "." && under !== "o") put(from + i + hx, HEAD_Y + dy + top, key);
        });
      });
    }

    const faceY = flatten ? top - 1 : head;
    const place = ([ax, ay, rows]: Placed, [dx, dy]: Point) => paint(rows, ax + hx + dx, ay + dy);
    if (blush && !flatten) place(BLUSH, [0, faceY]);
    place(EYES[eyes], [look[0], faceY + look[1]]);
    // Looking up leaves no room for eyebrows below the outline.
    if (brows && look[1] >= 0) place(BROWS[brows], [look[0], faceY]);
    for (const hat of hats) place(hat, [0, top]);
  }

  // Effects shared by the plays; an age counts ticks since the effect began.

  /** A spark around its middle: 0 a dot, 1 small, 2 big. */
  spark(x: number, y: number, size: 0 | 1 | 2 = 1): void {
    if (size === 0) this.dot(x, y, "z");
    else if (size === 1) this.art(SPARK, x - 1, y - 1);
    else this.art(BIG_SPARK, x - 2, y - 2);
  }

  /** Sparks flying off a point. */
  burst(x: number, y: number, age: number, reach = 1): void {
    if (age < 0 || age > 5) return;
    const ways: readonly Point[] = [
      [-3, -1],
      [-2, -3],
      [0, -4],
      [2, -3],
      [3, -1],
    ];
    ways.forEach(([dx, dy], i) => {
      const far = (0.6 + age * 0.55) * reach;
      const drop = age * age * 0.12;
      const [px, py] = [x + dx * far, y + dy * far * 0.8 + drop];
      if (age < 3 && i % 2 === 1) this.spark(px, py, 1);
      else if (age < 5) this.dot(px, py, age < 2 ? "z" : "y");
    });
  }

  /** The sparks of a blow to the head, `far` steps on their way. */
  blow(far: number): void {
    BLOW_SPARKS.forEach(([[x, y], rows, [dx, dy]]) => this.art(rows, x + dx * far, y + dy * far));
  }

  /** Dust rolling away from the feet. */
  puff(x: number, y: number, age: number, dir: 1 | -1 = 1): void {
    if (age < 0 || age > 5) return;
    const at = x + dir * Math.ceil(age / 2);
    const rise = Math.floor(age / 2);
    if (age < 2) this.art([".u", "uu"], at, y - 1, { flip: dir < 0 });
    else if (age < 4) this.art([".uu.", "uuuu", ".uu."], at - 1, y - 2 - rise);
    else this.art(["u..u", "....", "u..u"], at - 1, y - 2 - rise);
  }

  /** Dust on both sides of a landing. */
  landing(age: number): void {
    this.puff(8, FLOOR, age, -1);
    this.puff(22, FLOOR, age, 1);
  }

  heart(x: number, y: number, small = false): void {
    this.art(small ? ["h.h", "hhh", ".h."] : [".h.h.", "hphhh", ".hhh.", "..h.."], x, y);
  }

  /** One z floating up from (x, y). */
  snore(x: number, y: number, age: number): void {
    if (age < 0 || age >= 24) return;
    const [dx, dy] = [Math.floor(age / 6) + (Math.floor(age / 4) % 2), -Math.floor(age / 4)];
    if (age < 9) this.art(["mmm", ".m.", "mmm"], x + dx, y + dy);
    else this.art(["mmmm", "..m.", ".m..", "mmmm"], x + dx, y + dy - 1);
  }

  sweat(x: number, y: number): void {
    this.art([".i.", "iIi", "iIi", ".i."], x, y);
  }
}

/** One of the buddy's animations. */
export interface Play {
  ticks: number;
  /** Repeats until something else plays. */
  loop?: boolean;
  /** The tick a loop holds under reduced motion; a loop without one keeps running there. */
  still?: number;
  draw: (stage: Stage, tick: number) => void;
}
