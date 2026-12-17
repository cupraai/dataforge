import { type AnimationEvent, type PointerEvent, useId } from "react";
import { classNames } from "@/shared/lib/classNames";

export type BrandMarkAnimation =
  | "bonk"
  | "blink"
  | "glance"
  | "hop"
  | "twinkle"
  | "dance"
  | "doze"
  | "wink"
  | "shine"
  | "think"
  | "music"
  | "loading";

/** Rows of pixels from (x, y); each letter is a palette key, "." is empty. */
interface PixelArt {
  x?: number;
  y?: number;
  rows: readonly string[];
}

// The sidebar and loading avatar: 24×18 pixel art, wider and more detailed than the minimal
// public/favicon.svg. components/_brand-mark.scss maps each key to a --brand-* token. Keys: o ink,
// s shine, a–d the gradient bands, w eye glint, p blush, h heart, y spark, z spark core, u dust.
// The head is drawn over the base, whose top row hides behind it: a squash lowers the head onto
// the feet and a stretch lifts it to show that row.
const ANVIL_BASE: PixelArt = {
  y: 11,
  rows: [
    "............occcccco....",
    "............occcccco....",
    "...........occcccccco...",
    "..........oddddddddddo..",
    "..........oddddooddddo..",
    "..........ooooo..ooooo..",
  ],
};

const ANVIL_HEAD: PixelArt = {
  y: 1,
  rows: [
    "...oooooooooooooooooooo.",
    ".oossssssssssssssssssso.",
    "oaaaaaaaaaaaaaaaaaaaaaao",
    ".ooaaaaaaaaaaaaaaaaaaaao",
    "...oooaaaaaaaaaaaaaaaaao",
    "......ooaaaaaaaaaaaaaaao",
    "........obbbbbbbbbbbbbbo",
    "........obbbbbbbbbbbbbbo",
    "........obbbbbbbbbbbbbbo",
    "........obbbbbbbbbbbbbbo",
    "........ooooccccccccooo.",
  ],
};

const EYES_OPEN: PixelArt = {
  x: 11,
  y: 5,
  rows: ["woo....woo", "ooo....ooo", "ooo....ooo", "ooo....ooo"],
};
const EYES_CLOSED: PixelArt = { x: 11, y: 7, rows: ["ooo....ooo"] };
const EYES_SQUINT: PixelArt = {
  x: 11,
  y: 4,
  rows: ["o........o", ".o......o.", "..o....o..", ".o......o.", "o........o"],
};
const EYES_HAPPY: PixelArt = {
  x: 10,
  y: 5,
  rows: ["..o......o..", ".o.o....o.o.", "o...o..o...o"],
};
const EYES_WINK: PixelArt = {
  x: 11,
  y: 5,
  rows: ["woo.......", "ooo.......", "ooo....ooo", "ooo......."],
};
const BLUSH: PixelArt = { x: 9, y: 9, rows: ["pp..........pp"] };

const SPARK = [".y.", "yzy", ".y."];
// Where each spark of a burst starts; components/_brand-mark.scss steps each one outward.
const BURST: readonly PixelArt[] = [
  { x: 9, y: -3, rows: SPARK },
  { x: 15, y: -2, rows: ["z"] },
  { x: 19, y: -3, rows: SPARK },
  { x: 23, y: 0, rows: ["z"] },
  { x: 5, y: -1, rows: ["z"] },
];
const DUST: readonly PixelArt[] = [
  { x: 8, y: 15, rows: [".u", "u."] },
  { x: 22, y: 15, rows: ["u.", ".u"] },
];
// Two z's that float up from the same spot, one after the other.
const DREAM: PixelArt = { x: 19, y: -5, rows: ["aaaa", "..a.", ".a..", "aaaa"] };
const DREAMS: readonly PixelArt[] = [DREAM, DREAM];
const HEART: PixelArt = { x: 16, y: -5, rows: [".h.h.", "hhhhh", ".hhh.", "..h.."] };
// A star that glints beside the winking eye: a dot, then the full spark.
const STAR: readonly PixelArt[] = [
  { x: 23, y: 1, rows: ["z"] },
  { x: 22, y: 0, rows: SPARK },
];
// The idea: a "?" above the head that turns into a "!".
const THOUGHT: readonly PixelArt[] = [
  { x: 16, y: -6, rows: [".aa.", "a..a", "..a.", "....", "..a."] },
  { x: 17, y: -7, rows: ["yy", "yy", "yy", "..", "yy"] },
];
// Two notes that float up from the same spot, one after the other.
const NOTE: PixelArt = { x: 17, y: -6, rows: ["..aa.", "..a.a", "..a..", "aaa..", "aa..."] };
const NOTES: readonly PixelArt[] = [NOTE, NOTE];
// A diagonal glint that components/_brand-mark.scss sweeps left to right across the head, clipped
// to the head's colored pixels so it passes under the eyes and never over the outline.
const GLINT: PixelArt = {
  x: -8,
  y: 1,
  rows: Array.from({ length: 11 }, (_, row) => {
    const at = Math.floor((10 - row) / 2);
    return ".".repeat(at) + "sww" + ".".repeat(5 - at);
  }),
};

/** One path per palette key; each row's run of a key is one rectangle. */
function pixelPaths({ x = 0, y = 0, rows }: PixelArt): [key: string, d: string][] {
  const paths = new Map<string, string>();
  rows.forEach((row, dy) => {
    let dx = 0;
    while (dx < row.length) {
      const key = row.charAt(dx);
      let width = 1;
      while (row.charAt(dx + width) === key) width += 1;
      if (key !== ".") {
        paths.set(key, `${paths.get(key) ?? ""}M${x + dx} ${y + dy}h${width}v1h-${width}z`);
      }
      dx += width;
    }
  });
  return [...paths];
}

function Pixels({ art, className }: { art: PixelArt; className?: string }) {
  return (
    <g className={className}>
      {pixelPaths(art).map(([key, d]) => (
        <path key={key} className={`brand-mark__px--${key}`} d={d} />
      ))}
    </g>
  );
}

// The head's colored pixels as one path: the glint's clip.
const HEAD_FILL = pixelPaths(ANVIL_HEAD)
  .filter(([key]) => key !== "o")
  .map(([, d]) => d)
  .join("");

interface BrandMarkProps {
  animation?: BrandMarkAnimation | null;
  className?: string;
  onPointerDown?: (event: PointerEvent<SVGSVGElement>) => void;
  /** A one-shot `animation` finished; never called for the looping "loading". */
  onDone?: () => void;
}

/** The DataForge anvil. Each `animation` moves its parts; see components/_brand-mark.scss. */
export function BrandMark({ animation, className, onDone, onPointerDown }: BrandMarkProps) {
  const clipId = useId();

  // Parts' own animations bubble here too; only the root's timer marks the end of the play.
  function handleAnimationEnd(event: AnimationEvent<SVGSVGElement>) {
    if (event.target === event.currentTarget) onDone?.();
  }

  return (
    <svg
      viewBox="0 0 24 18"
      shapeRendering="crispEdges"
      className={classNames("brand-mark", animation && `brand-mark--${animation}`, className)}
      aria-hidden="true"
      focusable="false"
      onAnimationEnd={handleAnimationEnd}
      onPointerDown={onPointerDown}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={HEAD_FILL} />
        </clipPath>
      </defs>
      <g className="brand-mark__figure">
        <Pixels art={ANVIL_BASE} />
        <g className="brand-mark__head">
          <Pixels art={ANVIL_HEAD} />
          <g className="brand-mark__effect brand-mark__shine" clipPath={`url(#${clipId})`}>
            <Pixels art={GLINT} />
          </g>
          <Pixels art={BLUSH} className="brand-mark__blush" />
          <g className="brand-mark__look">
            <Pixels art={EYES_OPEN} className="brand-mark__face brand-mark__face--open" />
            <Pixels art={EYES_CLOSED} className="brand-mark__face brand-mark__face--closed" />
            <Pixels art={EYES_SQUINT} className="brand-mark__face brand-mark__face--squint" />
            <Pixels art={EYES_HAPPY} className="brand-mark__face brand-mark__face--happy" />
            <Pixels art={EYES_WINK} className="brand-mark__face brand-mark__face--wink" />
          </g>
        </g>
      </g>
      <g className="brand-mark__effect brand-mark__burst">
        {BURST.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="brand-mark__effect brand-mark__dust">
        {DUST.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="brand-mark__effect brand-mark__dreams">
        {DREAMS.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <Pixels art={HEART} className="brand-mark__effect brand-mark__heart" />
      <g className="brand-mark__effect brand-mark__star">
        {STAR.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="brand-mark__effect brand-mark__thought">
        {THOUGHT.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="brand-mark__effect brand-mark__notes">
        {NOTES.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="brand-mark__effect brand-mark__twinkle">
        <Pixels art={{ x: 2, y: -1, rows: ["z"] }} />
        <Pixels art={{ x: 1, y: -2, rows: SPARK }} />
        <Pixels art={{ x: 0, y: -3, rows: ["..y..", "..y..", "yyzyy", "..y..", "..y.."] }} />
      </g>
    </svg>
  );
}
