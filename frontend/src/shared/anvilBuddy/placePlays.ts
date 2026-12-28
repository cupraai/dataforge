import {
  PARTY_HAT,
  FOLDER_BACK,
  FOLDER_FRONT,
  FOLDER_OPEN,
  MOTH,
  TUMBLEWEED,
  STAMP,
  LENS,
  SLATE,
  photo,
} from "./props";
import { art, FLOOR, STAGE, turn, type ColorKey, type Play, type Point, type Stage } from "./stage";
import {
  blinks,
  easeBoth,
  easeIn,
  easeOut,
  glide,
  jump,
  jumps,
  linear,
  lookAt,
  scatter,
  step,
  wave,
  within,
  type Jump,
} from "./timing";

// The loading screen: loops without a seam.

/** Two hops, then a high one with a spin; every landing lights one of three dots. */
export const loading: Play = {
  ticks: 56,
  loop: true,
  still: 38,
  draw(s, t) {
    const list: readonly Jump[] = [
      [2, 4, 8],
      [18, 4, 8],
      [35, 9, 12],
    ];
    const j = jumps(t, list);
    const lands = list.map(([at, , length]) => at + length);
    const lit = lands.filter((at) => t >= at).length;
    const last = within(t, 47, 49);
    s.buddy({
      y: j.y,
      feet: j.air ? "air" : "stand",
      flip: within(t, 39, 44),
      head: last ? 2 : within(t, 30, 33) ? 1 : within(t, 33, 35) ? 2 : j.head,
      look: j.air && !within(t, 35, 47) ? [0, -1] : [0, 0],
      eyes: last ? "squint" : within(t, 35, 54) ? "happy" : blinks(t, 14) ? "closed" : "open",
      blush: within(t, 35, 54),
    });
    lands.forEach((at, i) => {
      const age = t - at;
      if (within(age, 0, 6)) {
        s.blow(Math.floor(age / 2));
        if (i === 2) {
          s.burst(2, 4, age, 1.3);
          s.burst(24, 4, age, 1.3);
        }
      }
      s.landing(age);
    });
    [0, 1, 2].forEach((i) => {
      const bump = lit === i + 1 && t - lands[i] < 3 ? -1 : 0;
      s.rect(10 + i * 5, FLOOR + 4 + bump, 2, 2, lit > i ? "m" : "G");
    });
  },
};

/** The loading screen under reduced motion: only a spark on the horn grows and shrinks. */
export const waiting: Play = {
  ticks: 24,
  loop: true,
  draw(s, t) {
    s.buddy();
    s.spark(0, -1, ([0, 1, 2, 1] as const)[Math.floor(t / 6)]);
  },
};

/** A spark circles it like a spinner; every second lap it hops over. */
export const comet: Play = {
  ticks: 48,
  loop: true,
  still: 4,
  draw(s, t) {
    const at = (tick: number) => {
      const a = (tick / 24) * Math.PI * 2;
      return [
        Math.round(12 + Math.cos(a) * 20),
        Math.round(9 + Math.sin(a) * 6),
        Math.sin(a),
      ] as const;
    };
    const trail = (front: boolean) => {
      for (let i = 9; i >= 0; i -= 1) {
        const [x, y, side] = at(t - i * 0.55);
        if (side >= 0 !== front) continue;
        if (i === 0) s.spark(x, y, 2);
        else if (i < 3) s.spark(x, y, 1);
        else s.dot(x, y, i < 5 ? "z" : i < 7 ? "y" : "f");
      }
    };
    const [x, , side] = at(t);
    const hop = jump(t, 27, 6, 8);
    trail(false);
    s.buddy({
      y: hop.y,
      head: hop.head,
      feet: hop.air ? "air" : "stand",
      look: [Math.max(-2, Math.min(1, Math.round((x - 12) / 9))), side > 0.2 ? 1 : -1],
      eyes: within(t, 27, 40) ? "happy" : "open",
      blush: within(t, 27, 40),
    });
    trail(true);
    s.landing(t - 35);
  },
};

/** Its head is part of a conveyor belt: gray pictures get a stamp and leave in color. */
export const line: Play = {
  ticks: 108,
  loop: true,
  still: 20,
  draw(s, t) {
    const pictures = ["hills", "face", "sunset"] as const;
    const beat = t % 36;
    // One picture length every 36 ticks, with a stop under the stamp.
    const move = beat < 14 ? (beat * 18) / 14 : beat < 22 ? 18 : 18 + ((beat - 22) * 18) / 14;
    const belt = Math.round(Math.floor(t / 36) * 36 + move);
    const down = within(beat, 16, 19);
    const head = down ? 1 : 0;
    [
      [STAGE.x, -STAGE.x],
      [26, 26],
    ].forEach(([x, w]) => {
      s.rect(x, 1, w, 4, "o");
      s.rect(x, 2, w, 2, "k");
      for (let i = x; i < x + w; i += 1) if ((((i + belt) % 6) + 6) % 6 < 2) s.dot(i, 2, "G");
      const leg = x < 0 ? -16 : 38;
      s.rect(leg, 5, 3, 12, "o");
      s.rect(leg + 1, 5, 1, 12, "k");
    });
    s.buddy({
      head,
      look: beat < 14 ? [1, -2] : beat < 24 ? [0, -2] : [-2, -2],
      eyes: down ? "squint" : within(beat, 20, 30) ? "happy" : blinks(beat, 6) ? "closed" : "open",
      blush: within(beat, 16, 30),
    });
    for (let i = -1; i < 3; i += 1) {
      const n = Math.floor(t / 36);
      const x = 28 + i * 36 - Math.round(move);
      const done = i === -1 || (i === 0 && beat >= 17);
      const which = pictures[(((n + i) % 3) + 3) % 3];
      s.art(photo(done ? which : "blank"), x - 1, -7 + (x > 2 && x < 18 ? head : 0));
    }
    const sy = down
      ? -15 + head
      : beat < 13 || beat > 22
        ? -32
        : beat === 13 || beat === 22
          ? -26
          : beat < 16
            ? -20
            : -18;
    s.art(STAMP, 8, sy);
    if (within(beat, 17, 24))
      [
        [6, -6],
        [20, -5],
        [19, -10],
      ].forEach(([x, y], i) => s.spark(x, y, (beat + i) % 4 < 2 ? 1 : 0));
  },
};

const CRATE = art(`
  oooooooo
  oTnnnnTo
  onNNNNno
  oTnnnnTo
  oooooooo
`);
/** Runs at full speed past rolling clouds and jumps a crate. */
export const trot: Play = {
  ticks: 64,
  loop: true,
  still: 34,
  draw(s, t) {
    const hop = jump(t, 27, 10, 16);
    // Copies one loop apart keep the sky seamless.
    [
      [-14, -13],
      [22, -9],
    ].forEach(([x, y]) =>
      [-64, 0, 64].forEach((copy) => s.art([".LLL...", "LLLLLL.", ".LLLLLL"], x + copy + t, y)),
    );
    const run = Math.floor(t / 2) % 4;
    const road = Math.round(t * 1.5);
    for (let x = STAGE.x; x < STAGE.x + STAGE.w; x += 1) {
      const at = (((x - road) % 16) + 16) % 16;
      if (at < 9) s.dot(x, FLOOR + 1, "G");
      if (at === 12) s.dot(x, FLOOR + 3, "u");
      if (at === 4 || at === 5) s.dot(x, FLOOR + 3, "u");
    }
    s.art(CRATE, road - 41, FLOOR - 4);
    s.buddy({
      y: hop.air ? hop.y : run % 2 ? -1 : 0,
      head: hop.air ? hop.head : hop.head || (run % 2 ? 0 : 1),
      feet: hop.air ? "air" : run === 0 ? "left" : run === 2 ? "right" : "stand",
      look: [-1, within(t, 16, 30) ? 1 : 0],
      eyes: within(t, 28, 48) ? "happy" : blinks(t, 8, 56) ? "closed" : "open",
      brows: within(t, 16, 28) ? "firm" : null,
      blush: within(t, 28, 50),
    });
    if (!hop.air) {
      const p = t % 8;
      s.puff(22, FLOOR, p, 1);
    }
    if (!hop.air && t % 16 < 8) {
      s.line(29, 5, 34, 5, "u");
      s.line(28, 10, 32, 10, "u");
    }
    s.puff(8, FLOOR, t - 43, -1);
  },
};

// An empty folder.

const ROLL = [TUMBLEWEED];
for (let i = 0; i < 3; i += 1) ROLL.push(turn(ROLL[i]));
/** A tumbleweed blows through, bounces onto its head and makes a rather good wig. */
export const weed: Play = {
  ticks: 136,
  draw(s, t) {
    let x: number;
    let y: number;
    if (t < 36) {
      x = glide(t, 4, 36, 53, 24, linear);
      y = 6 - Math.abs(Math.round(Math.sin(((t - 6) / 10) * Math.PI) * 5));
    } else if (t < 46) {
      const p = (t - 36) / 10;
      x = Math.round(24 - 15 * p);
      y = Math.round(6 - 15 * p - 7 * Math.sin(p * Math.PI));
    } else if (t < 98) {
      x = 9;
      y = -9;
    } else if (t < 110) {
      const p = (t - 98) / 12;
      x = Math.round(9 - 20 * p);
      y = Math.round(-9 + 15 * p * p - 4 * Math.sin(p * Math.PI));
    } else {
      x = Math.round(-11 - (t - 110) * 1.25);
      y = 6 - Math.abs(Math.round(Math.sin(((t - 110) / 9) * Math.PI) * 4));
    }
    const on = within(t, 46, 98);
    const sway = within(t, 70, 90) ? [0, 1, 0, -1][Math.floor(t / 4) % 4] : 0;
    const head =
      step(t, [
        [0, 0],
        [46, 2],
        [49, 1],
        [52, 0],
        [96, 1],
        [98, 0],
      ]) + (within(t, 70, 90) && Math.floor(t / 4) % 2 ? 1 : 0);
    [
      [0, 1],
      [2, 9],
      [1, 15],
    ].forEach(([lag, wy]) => {
      const gust = within(t, 2, 34) ? t - 2 : within(t, 92, 122) ? t - 92 : -1;
      if (gust < 0) return;
      const wx = 40 - ((gust * 3 + lag * 17) % 64);
      s.line(wx, wy - 4, wx + 6, wy - 4, "u");
      s.dot(wx + 7, wy - 5, "u");
    });
    if (!on) {
      s.buddy({ look: lookAt(x + 5, y), eyes: blinks(t, 20, 116, 126) ? "closed" : "open", head });
      s.art(ROLL[Math.floor((x + 80) / 3) % 4], x, y);
    } else {
      s.buddy({
        hx: sway,
        head,
        look: within(t, 52, 66) ? [0, -2] : [0, 0],
        eyes: within(t, 46, 52)
          ? "wide"
          : blinks(t, 58, 66)
            ? "closed"
            : within(t, 70, 92)
              ? "happy"
              : "open",
        blush: within(t, 70, 92),
      });
      s.art(ROLL[0], x + sway, y + head);
      if (within(t, 72, 88))
        [
          [4, -8],
          [24, -5],
        ].forEach(([sx, sy], i) => s.spark(sx, sy, (t + i * 4) % 8 < 4 ? 1 : 0));
    }
  },
};

/** The folder on the ground, closed or open, with whatever sits between its two sides. */
const folder = (s: Stage, x: number, open: boolean, inside = () => {}) => {
  s.art(FOLDER_BACK, x, 5);
  if (open) {
    s.rect(x + 1, 8, 16, 6, "N");
    s.rect(x + 1, 8, 16, 1, "o");
  }
  inside();
  if (open) s.art(FOLDER_OPEN, x - 1, 11);
  else s.art(FOLDER_FRONT, x, 9);
};

/** Opens the folder; out comes one moth, which takes a seat on its head. */
export const moth: Play = {
  ticks: 140,
  draw(s, t) {
    const open = within(t, 26, 122);
    const wiggle = within(t, 18, 25) ? (t % 2 ? 1 : -1) : 0;
    let [mx, my] = [-10, 8];
    if (within(t, 28, 66)) {
      const p = (t - 28) / 38;
      const a = p * Math.PI * 3.2;
      mx = Math.round(-11 + 25 * p + Math.sin(a) * 9 * (1 - p));
      my = Math.round(8 - 16 * p - Math.sin(p * Math.PI) * 7 + wave(t, 7, 1));
    } else if (within(t, 66, 98)) {
      mx = 14;
      my = -4;
    } else if (t >= 98) {
      mx = 14 + Math.round((t - 98) * 0.8) + wave(t, 12, 3);
      my = -4 - Math.round((t - 98) * 0.8);
    }
    const slide =
      t < 9 ? glide(t, 0, 9, -30, 0, easeOut) : t >= 130 ? glide(t, 130, 139, 0, -30, easeIn) : 0;
    const seated = within(t, 66, 98);
    folder(s, -20 + wiggle + slide, open);
    s.buddy({
      hx: within(t, 10, 28) ? -1 : 0,
      head: step(t, [
        [0, 0],
        [28, -2],
        [34, 0],
        [66, 1],
        [69, 0],
      ]),
      look:
        t < 8
          ? [0, 0]
          : t < 28
            ? [-2, 1]
            : seated
              ? [0, -2]
              : t < 118
                ? lookAt(mx, my)
                : t < 128
                  ? [-2, 1]
                  : [0, 0],
      eyes: within(t, 28, 36)
        ? "wide"
        : blinks(t, 14, 74, 78, 126)
          ? "closed"
          : within(t, 82, 98)
            ? "happy"
            : "open",
      brows: within(t, 128, 137) ? "worry" : null,
      blush: within(t, 82, 98),
    });
    if (within(t, 28, 128)) s.art(MOTH[seated ? (t % 20 < 4 ? 1 : 0) : t % 2], mx - 3, my);
    if (within(t, 26, 32)) {
      s.puff(-17, 7, t - 26, -1);
      s.puff(-4, 7, t - 26, 1);
    }
  },
};

/** Casts a line into the folder and pulls up a picture. */
export const fishing: Play = {
  ticks: 156,
  draw(s, t) {
    const slide =
      t < 8 ? glide(t, 0, 8, -30, 0, easeOut) : t >= 147 ? glide(t, 147, 155, 0, -30, easeIn) : 0;
    const away =
      t < 10 ? glide(t, 0, 10, -30, 0, easeOut) : t >= 144 ? glide(t, 144, 154, 0, -30, easeIn) : 0;
    const nibble = within(t, 44, 47) || within(t, 56, 59) || within(t, 61, 64);
    const pull = within(t, 68, 82);
    const up = t >= 82;
    const shake = pull ? (t % 2 ? 1 : 0) : 0;
    const tipY = -9 + away + (nibble ? 2 : pull ? 5 + shake : up && t < 86 ? -3 : wave(t, 40, 1));
    const tipX = -12 + (pull ? 1 : 0);
    const swing = within(t, 84, 112)
      ? wave(t - 84, 14, Math.max(0, 4 - Math.floor((t - 84) / 7)))
      : 0;
    const catchY = step(t, [
      [82, 2],
      [83, -2],
      [85, -4],
      [87, -3],
      [89, -2],
    ]);
    const land = t >= 122;
    const p = within(t, 112, 122) ? (t - 112) / 10 : 0;
    const open = t >= 6 && t < 146;
    folder(s, -20 + slide, open, () => {
      if (!up && t > 8) {
        s.line(tipX, tipY, tipX, 11, "g");
        if (t > 16) s.dot(tipX, 9 + (nibble ? 2 : 0), "r");
      }
    });
    const hop = jumps(t, [
      [90, 2, 6],
      [98, 2, 6],
    ]);
    s.buddy({
      x:
        shake +
        step(t, [
          [0, 0],
          [68, 1],
          [82, 2],
          [85, 0],
        ]),
      y: hop.y,
      feet: hop.air ? "air" : "stand",
      hx: pull ? 1 : 0,
      head: hop.head || (pull ? (Math.floor(t / 3) % 2 ? 1 : 0) : within(t, 122, 125) ? 1 : 0),
      heat: (row) => (pull && (t - 67) * 1.6 > 17 - row ? 1 : 0),
      look:
        t < 2 || t >= 146
          ? [0, 0]
          : t < 12
            ? [-2, 0]
            : within(t, 24, 40)
              ? t < 32
                ? [1, 0]
                : [0, -1]
              : up
                ? land
                  ? [0, -2]
                  : [-2, -1]
                : [-2, 1],
      eyes: pull
        ? "squint"
        : within(t, 44, 66)
          ? "wide"
          : within(t, 84, 112)
            ? "shiny"
            : blinks(t, 20, 36, 40, 118, 150)
              ? "closed"
              : within(t, 128, 142)
                ? "happy"
                : "open",
      brows: within(t, 34, 43) ? "worry" : null,
      blush: pull || within(t, 84, 112) || within(t, 128, 142),
    });
    // The rod is held by the horn.
    const bend = pull ? 3 : 0;
    s.line(5 + shake, 3 + away, -5, -4 + bend + away, "n");
    s.line(5 + shake, 4 + away, -4, -3 + bend + away, "N");
    s.line(-5, -4 + bend + away, tipX, tipY, "n");
    if (up && t < 112) {
      s.line(tipX, tipY, tipX + swing, tipY + 8 + catchY, "g");
      s.art(photo("sunset"), tipX + swing - 4, tipY + 9 + catchY);
      if (within(t, 84, 100))
        [
          [-19, 0],
          [-5, -5],
          [-4, 6],
        ].forEach(([sx, sy], i) => s.spark(sx, sy, (t + i * 2) % 6 < 3 ? 1 : 0));
      if (t < 88) {
        s.puff(-17, 7, t - 82, -1);
        s.puff(-5, 7, t - 82, 1);
      }
    } else if (up) {
      const px = land ? 9 : Math.round(-16 + 25 * p);
      const py = land ? -7 + (t < 125 ? 1 : 0) : Math.round(-7 * p - 10 * Math.sin(p * Math.PI));
      const off = t >= 144 ? glide(t, 144, 152, 0, -26, easeIn) : 0;
      if (off > -26) s.art(photo("sunset"), px, py + off);
      if (within(t, 126, 142)) s.heart(20, glide(t, 126, 142, -5, -11, linear));
    }
  },
};

// A cleared review queue.

const PAPER = ["r", "x", "e", "I", "v", "p"] as const;
/** A party hat drops into place, two poppers go off, and confetti rains down. */
export const party: Play = {
  ticks: 128,
  draw(s, t) {
    const pops = [18, 52];
    const pieces = (front: boolean) =>
      pops.forEach((at, pop) => {
        const age = t - at;
        if (age < 0) return;
        for (let i = 0; i < 34; i += 1) {
          if ((i % 3 === 0) !== front) continue;
          const [a, b, c] = [
            scatter(i + pop * 50),
            scatter(i + 100 + pop * 50),
            scatter(i + 200 + pop * 50),
          ];
          const left = i % 2 === 0;
          const vx = (left ? 1 : -1) * (0.5 + a * 2.2);
          const x =
            (left ? -16 : 40) +
            vx * age * Math.max(0.35, 1 - age / 50) +
            Math.round(Math.sin((age + i) / 4) * 1.4);
          const y = 15 - (1.6 + b * 1.7) * age + 0.052 * age * age * (0.7 + c * 0.5);
          const drop = Math.min(y, FLOOR + 1);
          if (y > FLOOR + 1 && age > 56 + c * 14) continue;
          if (Math.floor((age + i) / 3) % 3 && y < FLOOR) s.rect(x, drop, 2, 1, PAPER[i % 6]);
          else s.dot(x, drop, PAPER[i % 6]);
        }
      });
    pieces(false);
    const drop =
      t < 12 ? glide(t, 2, 12, -30, 0, easeIn) : t >= 114 ? glide(t, 114, 124, 0, -30, easeIn) : 0;
    const hop = jumps(t, [
      [20, 4, 8],
      [32, 4, 8],
      [54, 5, 9],
      [68, 2, 6],
      [78, 2, 6],
    ]);
    s.buddy({
      y: hop.y,
      feet: hop.air ? "air" : "stand",
      head: hop.head || (within(t, 12, 14) ? 1 : 0),
      look: t < 12 ? [0, -2] : within(t, 52, 66) ? [0, -1] : [0, 0],
      eyes: within(t, 12, 15)
        ? "squint"
        : within(t, 20, 52) || within(t, 66, 108)
          ? "happy"
          : blinks(t, 110, 122)
            ? "closed"
            : "open",
      blush: within(t, 18, 112),
      hats: [[12, -6 + drop, PARTY_HAT]],
    });
    pieces(true);
    pops.forEach((at) => {
      const age = t - at;
      if (within(age, -6, 16))
        [-19, 36].forEach((x) => {
          const flip = x > 0;
          s.art(
            ["...oo", "..ozr", ".oxro", "orxo.", ".oo.."],
            x,
            13 + (age < 0 ? (age % 2 ? 1 : 0) : age > 10 ? age - 10 : 0),
            { flip },
          );
          if (within(age, 0, 3)) s.spark(flip ? 35 : -13, 12, 2);
        });
    });
  },
};

const ROCKETS: readonly (readonly [
  at: number,
  x: number,
  top: number,
  key: ColorKey,
  light: ColorKey,
])[] = [
  [8, -10, -7, "r", "p"],
  [32, 34, -9, "x", "z"],
  [56, 12, -11, "I", "i"],
  [76, -8, -8, "e", "M"],
  [80, 32, -6, "v", "p"],
];
/** Watches rockets go up all around it. */
export const fireworks: Play = {
  ticks: 132,
  draw(s, t) {
    let watch: Point = [0, 0];
    ROCKETS.forEach(([at, x, top, key, light]) => {
      const rise = t - at;
      if (within(rise, 0, 12)) {
        const y = glide(rise, 0, 12, 20, top, easeOut);
        s.dot(x, y, "w");
        s.dot(x, y + 1, "z");
        s.dot(x + (rise % 2), y + 2, "y");
        s.dot(x - (rise % 2), y + 4, "f");
        watch = lookAt(x, y);
      }
      const age = rise - 12;
      if (within(age, 0, 26)) {
        const far = 9.5 * (1 - (1 - Math.min(1, age / 12)) ** 2);
        const fall = Math.max(0, age - 8) ** 2 * 0.02;
        for (let i = 0; i < 12; i += 1) {
          const a = (i / 12) * Math.PI * 2;
          const put = (r: number, k: ColorKey) =>
            s.dot(x + Math.cos(a) * r * 1.1, top + Math.sin(a) * r + fall, k);
          if (age < 18 || (age + i) % 3) put(far, age < 6 ? "w" : i % 2 ? key : light);
          if (age > 1 && age < 16) put(far * 0.7, key);
          if (age > 2 && age < 10) put(far * 0.4, light);
        }
        if (age < 3) s.spark(x, top, 2);
        if (age < 12) watch = lookAt(x, top);
      }
    });
    const hop = jumps(t, [
      [104, 2, 6],
      [113, 2, 6],
    ]);
    const lit = ROCKETS.some(([at]) => within(t - at - 12, 0, 2));
    s.buddy({
      y: hop.y,
      head: hop.head,
      feet: hop.air ? "air" : "stand",
      look: t < 100 ? watch : [0, 0],
      flash: lit ? 0.35 : 0,
      eyes: blinks(t, 5, 52, 126) ? "closed" : within(t, 102, 124) ? "happy" : "open",
      blush: t >= 44 && t < 124,
    });
  },
};

// Statistics with nothing to count.

/** A magnifying glass checks the floor, then its eye. The result: zero. */
export const lens: Play = {
  ticks: 136,
  draw(s, t) {
    const out = t >= 104;
    let [x, y] = [34, 2];
    if (t < 14) x = glide(t, 0, 14, 54, 27, easeOut);
    else if (t < 34) {
      x = 27 + wave(t - 14, 20, 3);
      y = 6;
    } else if (t < 58) {
      x = glide(t, 34, 52, 27, -14, easeBoth);
      y = 6;
    } else if (t < 92) {
      x = glide(t, 58, 66, -14, 7, easeBoth);
      y = glide(t, 58, 66, 6, 1, easeBoth);
    } else {
      x = glide(t, 92, 106, 7, 56, easeIn);
      y = 1;
    }
    const over = within(t, 66, 92);
    const drawLens = () => {
      s.art(LENS, x, y, { map: over ? { i: "a" } : {} });
      if (!over) s.rect(x + 3, y + 3, 2, 1, "w");
      for (let i = 0; i < 6; i += 1) {
        s.dot(x + 9 + i, y + 9 + i, "o");
        s.dot(x + 10 + i, y + 9 + i, "n");
        s.dot(x + 11 + i, y + 9 + i, "o");
        s.dot(x + 10 + i, y + 8 + i, "o");
      }
    };
    const shut = blinks(t, 76, 80);
    s.buddy({
      look: out ? (t < 124 ? [0, -2] : [0, 0]) : over ? [0, 0] : lookAt(x + 5, y + 6),
      head: within(t, 66, 68) ? 1 : 0,
      eyes: blinks(t, 24, 46, 76, 80, 118) ? "closed" : within(t, 120, 132) ? "half" : "open",
      brows: within(t, 112, 132) ? "worry" : null,
    });
    drawLens();
    if (over) {
      // The eye behind the glass, three times its size.
      s.rect(x + 2, y + 6, 7, 3, "b");
      if (shut) s.rect(x + 2, y + 5, 7, 2, "o");
      else {
        const dx = within(t, 84, 90) ? -1 : 0;
        s.rect(x + 3 + dx, y + 2, 5, 7, "o");
        s.rect(x + 3 + dx, y + 2, 2, 2, "w");
        s.dot(x + 7 + dx, y + 7, "a");
      }
    }
    if (out && t < 132) {
      const rise =
        glide(t, 104, 110, 2, -10, easeOut) + (t >= 126 ? glide(t, 126, 132, 0, -12, easeIn) : 0);
      s.art(
        [
          "..oooo..",
          ".ommmmo.",
          "ommoommo",
          "omo..omo",
          "omo..omo",
          "ommoommo",
          ".ommmmo.",
          "..oooo..",
        ],
        11,
        rise,
      );
    }
  },
};

// An empty Studio project.

/** The clapperboard's striped arm, hinged on the left; its free end stands ``up`` pixels open. */
function clapperArm(s: Stage, x: number, y: number, up: number) {
  for (let i = 0; i < 16; i += 1) {
    const rise = Math.round((i / 15) * up);
    const end = i === 0 || i === 15;
    const stripe = end ? "o" : Math.floor((i + 1) / 3) % 2 ? "k" : "l";
    s.dot(x + i, y - rise, "o");
    s.dot(x + i, y + 1 - rise, stripe);
    s.dot(x + i, y + 2 - rise, stripe);
    s.dot(x + i, y + 3 - rise, "o");
  }
}

const FIRST_PICTURES = [photo("hills"), photo("sunset"), photo("buddy")];

/** A clapperboard comes in and snaps; the buddy starts, and the first pictures roll in on film. */
export const clapper: Play = {
  ticks: 134,
  draw(s, t) {
    const x = t < 100 ? glide(t, 2, 14, -50, -21, easeOut) : glide(t, 112, 124, -21, -52, easeIn);
    const up = step(t, [
      [0, 0],
      [18, 2],
      [20, 4],
      [22, 6],
      [24, 7],
      [34, 0],
    ]);
    const start = jump(t, 35, 3, 6);
    const film = t < 104 ? glide(t, 46, 66, 54, 26, easeOut) : glide(t, 108, 122, 26, 56, easeIn);
    const proud = within(t, 70, 104);
    const nod = proud && Math.floor(t / 6) % 3 === 0 ? 1 : 0;
    s.buddy({
      y: start.y,
      feet: start.air ? "air" : "stand",
      head: start.head || (within(t, 28, 34) ? -1 : nod),
      look: t < 4 || t >= 108 ? [0, 0] : t < 44 ? lookAt(x + 8, 6) : lookAt(film + 10, 8),
      eyes: within(t, 34, 38)
        ? "squint"
        : within(t, 26, 34)
          ? "wide"
          : proud
            ? "happy"
            : blinks(t, 10, 58, 116)
              ? "closed"
              : "open",
      blush: proud,
    });
    if (t < 125) {
      const y = FLOOR + 2 - SLATE.length;
      s.art(SLATE, x, y);
      clapperArm(s, x, y - 3, up);
      s.burst(x + 14, y - 3, t - 34, 0.9);
    }
    if (within(t, 46, 123)) {
      const y = 6;
      s.rect(film, y, 28, 12, "k");
      s.rect(film, y, 28, 1, "o");
      s.rect(film, y + 11, 28, 1, "o");
      s.rect(film, y, 1, 12, "o");
      for (let i = 0; i < 9; i += 1) {
        s.dot(film + 2 + i * 3, y + 1, "l");
        s.dot(film + 2 + i * 3, y + 10, "l");
      }
      FIRST_PICTURES.forEach((rows, i) =>
        s.art(
          rows.slice(1, 6).map((row) => row.slice(1, 7)),
          film + 2 + i * 9,
          y + 3,
        ),
      );
      if (within(t, 72, 80)) s.spark(film + 7, y - 2, t < 74 ? 0 : 1);
      if (within(t, 82, 90)) s.spark(film + 16, y - 2, t < 84 ? 0 : 1);
    }
  },
};

// A Studio prompt without a take.

const EASEL_PICTURE = art(`
  iiiiiiiiizzzii
  iiwwiiiiizzzii
  iwwwwiiiizzzii
  iiiiiiiiiiiiii
  iiiiieeiiiiiii
  ieeieeeeiieeei
  eeeeeeeeeeeeee
  EEEeeeeEEeeeEE
  EEEEEEEEEEEEEE
`);
const STATIC: readonly ColorKey[] = ["G", "g", "k", "u", "G", "l"];

/** An easel with a canvas of 14×9 pixels, which ``pixel`` colors. */
function easel(s: Stage, x: number, y: number, pixel: (dx: number, dy: number) => ColorKey) {
  for (const [from, to] of [
    [3, 0],
    [14, 17],
  ]) {
    s.line(x + from, y + 13, x + to, FLOOR + 1, "o");
    s.line(x + from + 1, y + 13, x + to + 1, FLOOR + 1, "n");
  }
  s.rect(x + 8, y - 3, 2, FLOOR + 3 - y, "n");
  s.box(x, y, 18, 13, "l");
  for (let dy = 0; dy < 9; dy += 1) {
    for (let dx = 0; dx < 14; dx += 1) s.dot(x + 2 + dx, y + 2 + dy, pixel(dx, dy));
  }
  s.rect(x - 1, y + 13, 20, 1, "N");
}

/** Static on a blank canvas settles into a picture, and is gone again: it was only imagined. */
export const canvas: Play = {
  ticks: 140,
  draw(s, t) {
    const x = t < 104 ? glide(t, 2, 16, 56, 27, easeOut) : glide(t, 118, 130, 27, 58, easeIn);
    // How much of the canvas is static, and how much of that has become the picture.
    const noise = t < 60 ? (t - 18) / 8 : (108 - t) / 8;
    const clear = t < 60 ? (t - 28) / 26 : (100 - t) / 10;
    const seen = within(t, 56, 92);
    const lost = within(t, 100, 120);
    const joy = jump(t, 57, 3, 6);
    s.buddy({
      y: joy.y,
      feet: joy.air ? "air" : "stand",
      head: joy.head || (within(t, 24, 52) ? -1 : 0),
      look: t < 4 || t >= 110 ? [0, 0] : lookAt(x + 8, 3),
      eyes: seen
        ? "happy"
        : within(t, 108, 116)
          ? "half"
          : blinks(t, 20, 42, 98, 126)
            ? "closed"
            : "open",
      brows: lost && t >= 110 ? "worry" : null,
      blush: seen,
    });
    if (t >= 131) return;
    easel(s, x, -3, (dx, dy) => {
      const order = scatter(dx * 31 + dy * 17);
      if (order >= noise) return "l";
      if (order < clear) return EASEL_PICTURE[dy][dx] as ColorKey;
      return STATIC[Math.floor(scatter(dx * 7 + dy * 13 + Math.floor(t / 2) * 29) * STATIC.length)];
    });
    if (within(t, 60, 66)) s.spark(x + 16, -5, t < 63 ? 0 : 1);
    if (within(t, 70, 76)) s.spark(x + 2, -5, t < 73 ? 0 : 1);
  },
};
