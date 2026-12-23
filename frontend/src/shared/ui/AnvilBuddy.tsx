import { type AnimationEvent, type PointerEvent, useId } from "react";
import { classNames } from "@/shared/lib/classNames";

export type AnvilBuddyAnimation =
  | "bonk"
  | "perk"
  | "blink"
  | "blink-twice"
  | "glance"
  | "hop"
  | "twinkle"
  | "dance"
  | "doze"
  | "wink"
  | "shine"
  | "think"
  | "music"
  | "loading"
  | "sleep";

/** Rows of pixels from (x, y); each letter is a palette key, "." is empty. */
interface PixelArt {
  x?: number;
  y?: number;
  rows: readonly string[];
}

// The sidebar and loading anvil buddy: 24×18 pixel art, wider and more detailed than the minimal
// public/favicon.svg. components/_anvil-buddy.scss maps each key to a --anvil-buddy-* token.
// Keys: o ink, s shine, a–d the gradient bands, w eye glint, p blush, h heart, y spark, z spark
// core, u dust.
// The head is drawn over the base, whose top row hides behind it: a squash lowers the head onto
// the feet and a stretch lifts it to show that row.
const ANVIL_BUDDY_BASE: PixelArt = {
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

const ANVIL_BUDDY_HEAD: PixelArt = {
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
// Where each spark of a burst starts; components/_anvil-buddy.scss steps each one outward.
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
// A diagonal glint that components/_anvil-buddy.scss sweeps left to right across the head, clipped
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
        <path key={key} className={`anvil-buddy__px--${key}`} d={d} />
      ))}
    </g>
  );
}

// The head's colored pixels as one path: the glint's clip.
const HEAD_FILL = pixelPaths(ANVIL_BUDDY_HEAD)
  .filter(([key]) => key !== "o")
  .map(([, d]) => d)
  .join("");

interface AnvilBuddyProps {
  animation?: AnvilBuddyAnimation | null;
  className?: string;
  onPointerDown?: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerEnter?: (event: PointerEvent<SVGSVGElement>) => void;
  /** A one-shot `animation` finished; never called for the looping "loading" and "sleep". */
  onDone?: () => void;
}

/** DataForge's anvil buddy. Each `animation` moves its parts; see components/_anvil-buddy.scss. */
export function AnvilBuddy({
  animation,
  className,
  onDone,
  onPointerDown,
  onPointerEnter,
}: AnvilBuddyProps) {
  const clipId = useId();

  // Parts' own animations bubble here too; only the root's timer marks the end of the play.
  function handleAnimationEnd(event: AnimationEvent<SVGSVGElement>) {
    if (event.target === event.currentTarget) onDone?.();
  }

  return (
    <svg
      viewBox="0 0 24 18"
      shapeRendering="crispEdges"
      className={classNames("anvil-buddy", animation && `anvil-buddy--${animation}`, className)}
      aria-hidden="true"
      focusable="false"
      onAnimationEnd={handleAnimationEnd}
      onPointerDown={onPointerDown}
      onPointerEnter={onPointerEnter}
    >
      <defs>
        <clipPath id={clipId}>
          <path d={HEAD_FILL} />
        </clipPath>
      </defs>
      <g className="anvil-buddy__figure">
        <Pixels art={ANVIL_BUDDY_BASE} />
        <g className="anvil-buddy__head">
          <Pixels art={ANVIL_BUDDY_HEAD} />
          <g className="anvil-buddy__effect anvil-buddy__shine" clipPath={`url(#${clipId})`}>
            <Pixels art={GLINT} />
          </g>
          <Pixels art={BLUSH} className="anvil-buddy__blush" />
          <g className="anvil-buddy__look">
            <Pixels art={EYES_OPEN} className="anvil-buddy__face anvil-buddy__face--open" />
            <Pixels art={EYES_CLOSED} className="anvil-buddy__face anvil-buddy__face--closed" />
            <Pixels art={EYES_SQUINT} className="anvil-buddy__face anvil-buddy__face--squint" />
            <Pixels art={EYES_HAPPY} className="anvil-buddy__face anvil-buddy__face--happy" />
            <Pixels art={EYES_WINK} className="anvil-buddy__face anvil-buddy__face--wink" />
          </g>
        </g>
      </g>
      <g className="anvil-buddy__effect anvil-buddy__burst">
        {BURST.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="anvil-buddy__effect anvil-buddy__dust">
        {DUST.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="anvil-buddy__effect anvil-buddy__dreams">
        {DREAMS.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <Pixels art={HEART} className="anvil-buddy__effect anvil-buddy__heart" />
      <g className="anvil-buddy__effect anvil-buddy__star">
        {STAR.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="anvil-buddy__effect anvil-buddy__thought">
        {THOUGHT.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="anvil-buddy__effect anvil-buddy__notes">
        {NOTES.map((art, index) => (
          <Pixels key={index} art={art} />
        ))}
      </g>
      <g className="anvil-buddy__effect anvil-buddy__twinkle">
        <Pixels art={{ x: 2, y: -1, rows: ["z"] }} />
        <Pixels art={{ x: 1, y: -2, rows: SPARK }} />
        <Pixels art={{ x: 0, y: -3, rows: ["..y..", "..y..", "yyzyy", "..y..", "..y.."] }} />
      </g>
    </svg>
  );
}
