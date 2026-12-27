import { BUTTERFLY, CAMERA, FEATHER, NOTE, photo } from "./props";
import { art, FLOOR, type ColorKey, type Play, type Point } from "./stage";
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

// The sidebar shows the stage only from x -7 to 28 and y -7 to 19, so these plays stay close to the
// buddy, and their props come in from the left or the top.

/** Leans over to look into the app, checks the folders below, and nods. */
export const glance: Play = {
  ticks: 86,
  draw(s, t) {
    s.buddy({
      hx: within(t, 10, 42) || within(t, 56, 64) ? 1 : 0,
      head: step(t, [
        [0, 0],
        [12, -1],
        [23, 0],
        [68, 1],
        [71, 0],
        [74, 1],
        [77, 0],
      ]),
      look: step<Point>(t, [
        [0, [0, 0]],
        [9, [1, 0]],
        [13, [1, -1]],
        [23, [1, 0]],
        [31, [1, 1]],
        [43, [-1, 1]],
        [55, [1, 0]],
        [65, [0, 0]],
      ]),
      eyes: blinks(t, 5, 21, 41, 63) ? "closed" : within(t, 67, 81) ? "happy" : "open",
      blush: within(t, 67, 83),
    });
  },
};

/** A small hop, a bigger one, then a deep breath and a high jump with a spin. */
export const hop: Play = {
  ticks: 88,
  draw(s, t) {
    const list: readonly Jump[] = [
      [6, 2, 5],
      [16, 4, 7],
      [38, 7, 11],
      [56, 2, 5],
      [65, 2, 5],
    ];
    const j = jumps(t, list);
    const ready = within(t, 28, 38);
    s.buddy({
      y: j.y,
      feet: j.air ? "air" : "stand",
      flip: within(t, 41, 46),
      head: ready ? (t < 31 ? 1 : 2) : within(t, 49, 52) ? 2 : j.head,
      eyes: ready
        ? "open"
        : blinks(t, 25, 84)
          ? "closed"
          : within(t, 49, 52)
            ? "squint"
            : within(t, 38, 78)
              ? "happy"
              : "open",
      brows: ready && t > 30 ? "firm" : null,
      blush: within(t, 38, 80),
    });
    list.forEach(([at, height, length]) => {
      if (height > 2) {
        s.landing(t - at - length);
      }
    });
    if (within(t, 40, 48)) {
      const up = j.y + 17;
      s.line(9, up, 9, up + 2, "u");
      s.line(16, up + 1, 16, up + 3, "u");
      s.line(22, up, 22, up + 2, "u");
    }
    if (within(t, 50, 58))
      [
        [2, -2],
        [26, 0],
        [14, -4],
      ].forEach(([x, y], i) => s.spark(x, y, (t + i) % 4 < 2 ? 1 : 0));
  },
};

/** The sparkle on the horn circles the buddy once and settles where it was. */
export const twinkle: Play = {
  ticks: 96,
  draw(s, t) {
    const [leave, back] = [22, 62];
    const orbit = (tick: number): Point => {
      const a =
        -2.45 + easeBoth(Math.min(1, Math.max(0, (tick - leave) / (back - leave)))) * Math.PI * 2;
      return [Math.round(12 + Math.cos(a) * 15), Math.round(4.5 + Math.sin(a) * 8.5)];
    };
    const [x, y] = orbit(t);
    const j = jumps(t, [[78, 2, 6]]);
    s.buddy({
      y: j.y,
      feet: j.air ? "air" : "stand",
      head: j.head || (within(t, back, back + 2) ? 1 : 0),
      look: t < 6 || t >= 72 ? [0, 0] : t < leave || t >= back ? [-2, -1] : lookAt(x, y),
      eyes: blinks(t, 14, 70, 93) ? "closed" : within(t, 74, 90) ? "happy" : "open",
      blush: within(t, back + 2, 91),
    });
    if (t < leave || t >= back) {
      const size = step<0 | 1 | 2 | null>(t, [
        [0, null],
        [3, 0],
        [5, 1],
        [7, 2],
        [9, 1],
        [11, 0],
        [13, null],
        [15, 0],
        [16, 1],
        [18, 2],
        [back + 2, 1],
        [back + 4, 2],
        [back + 7, 1],
        [back + 9, 0],
        [back + 11, null],
      ]);
      if (size !== null) s.spark(0, -1, size);
      s.burst(0, -1, t - back, 0.8);
    } else {
      for (let i = 7; i > 0; i -= 1) {
        const [tx, ty] = orbit(t - i * 0.7);
        if (t - i * 0.7 >= leave) s.dot(tx, ty + (i > 5 ? 1 : 0), i < 3 ? "z" : i < 6 ? "y" : "f");
      }
      s.spark(x, y, t % 4 < 2 ? 2 : 1);
    }
  },
};

/** A lit dance floor, real steps, a turn, two jumps and a finishing pose. */
export const dance: Play = {
  ticks: 124,
  draw(s, t) {
    const on = within(t, 4, 114);
    const b = Math.floor((t - 8) / 4);
    const moving = t >= 8 && b < 24;
    const X = [-1, -2, -2, -1, 1, 2, 2, 1, -1, 1, -1, 1, 0, 0, 0, 0, 0, 0, 0, 0, -1, 1, -1, 0];
    const j = jumps(t, [
      [73, 3, 6],
      [82, 3, 6],
    ]);
    const jumping = within(b, 16, 20);
    if (on) {
      for (let i = 0; i < 5; i += 1) {
        if (t < 5 + i * 2 || t >= 104 + i * 2) continue;
        const key = (["r", "x", "e", "I", "v"] as const)[(i + Math.floor(t / 4) * 2) % 5];
        const lit = (i + Math.floor(t / 4)) % 3 === 0;
        s.rect(1 + i * 5, FLOOR + 1, 4, 1, lit ? "w" : key);
        s.rect(1 + i * 5, FLOOR + 2, 4, 1, key);
      }
    }
    s.buddy({
      x: moving ? X[b] : 0,
      y: j.y,
      hx: moving && !jumping ? (b % 2 ? 1 : -1) : 0,
      head: j.head || (moving && !jumping && b % 2 ? 1 : 0),
      feet: j.air ? "air" : moving && b < 12 ? (b % 2 ? "left" : "right") : "stand",
      flip: within(b, 12, 16),
      look: within(t, 2, 8) ? [0, 1] : [0, 0],
      eyes:
        t < 8
          ? "open"
          : within(t, 104, 114)
            ? "wink"
            : moving
              ? "happy"
              : blinks(t, 118)
                ? "closed"
                : "open",
      blush: within(t, 8, 116),
    });
    if (within(t, 104, 112)) s.spark(25, 4, t < 106 ? 0 : t < 110 ? 2 : 1);
  },
};

/** Fights sleep twice, slowly tips over, and jolts awake. */
export const doze: Play = {
  ticks: 132,
  draw(s, t) {
    const awake = 102;
    const asleep = within(t, 54, awake);
    s.buddy({
      y: step(t, [
        [0, 0],
        [awake, -2],
        [awake + 2, -1],
        [awake + 3, 0],
      ]),
      feet: within(t, awake, awake + 3) ? "air" : "stand",
      head: step(t, [
        [0, 0],
        [10, 1],
        [16, 2],
        [20, -1],
        [24, 0],
        [32, 1],
        [38, 2],
        [42, -1],
        [45, 0],
        [50, 1],
        [56, 2],
        [72, 1],
        [84, 2],
        [awake, -2],
        [awake + 4, 1],
        [awake + 6, 0],
      ]),
      hx: step(t, [
        [0, 0],
        [62, 1],
        [78, 2],
        [92, 3],
        [awake, 0],
      ]),
      look: within(t, 110, 116) ? [-2, 0] : within(t, 117, 123) ? [1, 0] : [0, 0],
      eyes:
        t < 4
          ? "open"
          : t < 14
            ? "half"
            : t < 20
              ? "closed"
              : t < 26
                ? "wide"
                : blinks(t, 27)
                  ? "closed"
                  : t < 36
                    ? "half"
                    : t < 42
                      ? "closed"
                      : t < 47
                        ? "open"
                        : t < 54
                          ? "half"
                          : asleep
                            ? "closed"
                            : t < awake + 7
                              ? "wide"
                              : blinks(t, 116, 126)
                                ? "closed"
                                : "open",
      blush: t >= 58 && t < 129,
    });
    if (asleep) [58, 76].forEach((at) => s.snore(23, -1, t - at));
    if (within(t, awake, awake + 6))
      [
        [4, -3],
        [15, -5],
        [26, -3],
      ].forEach(([x, y], i) =>
        s.line(
          x,
          y - Math.floor((t - awake) / 3),
          x + (i - 1),
          y - 1 - Math.floor((t - awake) / 3),
          "z",
        ),
      );
    if (within(t, 112, 127)) s.sweat(25, 1 + Math.floor((t - 112) / 5));
  },
};

/** One slow wink with its star, then a smile and a small hop. */
export const wink: Play = {
  ticks: 60,
  draw(s, t) {
    const j = jumps(t, [[36, 2, 6]]);
    const winking = within(t, 12, 27);
    s.buddy({
      y: j.y,
      feet: j.air ? "air" : "stand",
      hx: winking ? 1 : 0,
      head:
        j.head ||
        step(t, [
          [0, 0],
          [9, -1],
          [12, 1],
          [14, 0],
        ]),
      eyes: winking ? "wink" : within(t, 30, 52) ? "happy" : blinks(t, 4, 55) ? "closed" : "open",
      blush: within(t, 12, 54),
    });
    if (winking)
      s.spark(
        26,
        3,
        step(t, [
          [12, 0],
          [14, 1],
          [16, 2],
          [22, 1],
          [25, 0],
        ]),
      );
  },
};

const CLOTH = [
  art(`
    ..ooooooo.
    .ozxzxzxxo
    oxzxxxxXxo
    oXxXxXxXo.
    .o.o.o.o..
  `),
  art(`
    .ooooooo..
    oxzxzxzxo.
    oxXxxxxzxo
    .oXxXxXxXo
    ..o.o.o.o.
  `),
];
/** A cloth polishes its head, then the light sweeps over it twice. */
export const shine: Play = {
  ticks: 112,
  draw(s, t) {
    const rub = within(t, 10, 50);
    const x = rub ? Math.round(8 - 6 * Math.cos(((t - 10) / 13.4) * Math.PI * 2)) : 2;
    const y =
      t < 10 ? glide(t, 1, 10, -30, -3, easeOut) : t < 50 ? -3 : glide(t, 50, 60, -3, -32, easeIn);
    const sweep = within(t, 60, 77)
      ? -8 + (t - 60) * 2
      : within(t, 82, 99)
        ? -8 + (t - 82) * 2
        : null;
    s.buddy({
      hx: rub ? (x > 10 ? 1 : x < 6 ? -1 : 0) : 0,
      head: rub ? (Math.floor(t / 4) % 2 ? 1 : 0) : 0,
      glint: sweep,
      look: within(t, 2, 10) ? [0, -2] : within(t, 51, 58) ? [0, -2] : [0, 0],
      eyes: rub
        ? within(t, 30, 50)
          ? "happy"
          : "closed"
        : within(t, 64, 106)
          ? "happy"
          : blinks(t, 109)
            ? "closed"
            : "open",
      blush: within(t, 14, 108),
    });
    if (t >= 1 && t < 60)
      s.art(CLOTH[Math.floor(t / 3) % 2], x, y + (rub ? Math.floor(t / 4) % 2 : 0), {
        map: { x: "p", z: "l", X: "h" },
      });
    if (rub)
      [0, 1, 2].forEach((i) => {
        const age = (t + i * 5) % 15;
        if (age < 8)
          s.dot(
            x + 1 + i * 4 + (i % 2 ? 1 : -1) * Math.floor(age / 3),
            -4 - Math.floor(age / 3),
            i % 2 ? "z" : "i",
          );
      });
    [
      [76, 22, 1],
      [80, 4, 1],
      [98, 14, 0],
      [101, 23, 5],
    ].forEach(([at, sx, sy]) => {
      const age = t - at;
      if (within(age, 0, 8)) s.spark(sx, sy, age < 2 ? 0 : age < 6 ? 2 : 1);
    });
  },
};

const QUESTION = [".mm.", "m..m", "..m.", "....", "..m."];
const bulbArt = (on: boolean) => [
  ".ooo.",
  on ? "ozwzo" : "ogggo",
  on ? "ozzzo" : "oggGo",
  on ? "oxzxo" : "ogGGo",
  ".oGo.",
  ".kGk.",
];
/** A question mark, a good long think, a flicker, and the light bulb goes on. */
export const think: Play = {
  ticks: 122,
  draw(s, t) {
    const [ponder, bulb, lit] = [42, 68, 77];
    const on = within(t, lit, 110) || within(t, 71, 72) || within(t, 74, 75);
    const up = t >= 108 ? glide(t, 108, 116, 0, -24, easeIn) : 0;
    s.buddy({
      hx: within(t, ponder, bulb) ? [0, 0, -1, -1][Math.floor(t / 5) % 4] : 0,
      head: step(t, [
        [0, 0],
        [ponder, 1],
        [bulb, 0],
        [lit, 1],
        [lit + 2, -1],
        [lit + 5, 0],
        [lit + 9, 1],
        [lit + 11, 0],
        [lit + 14, 1],
        [lit + 16, 0],
      ]),
      look:
        t < 8
          ? [0, 0]
          : within(t, 12, 22)
            ? [-2, 0]
            : within(t, 26, 36)
              ? [1, 0]
              : within(t, bulb, lit) || within(t, 108, 114)
                ? [0, -2]
                : [0, 0],
      eyes: blinks(t, 23, 38, 118)
        ? "closed"
        : within(t, ponder, bulb)
          ? within(t, 54, 60)
            ? "half"
            : "closed"
          : within(t, lit, lit + 12)
            ? "tall"
            : within(t, lit + 12, 108)
              ? "happy"
              : "open",
      brows: within(t, 26, 36) ? "worry" : null,
      blush: within(t, lit, 110),
    });
    if (within(t, 8, 40)) s.art(QUESTION, 15, -6 + (Math.floor(t / 6) % 2));
    if (within(t, ponder, bulb))
      [0, 1, 2].forEach((i) => {
        const n = Math.floor((t - ponder) / 4) % 4;
        s.rect(11 + i * 4, -3 - (n === i ? 1 : 0), 2, 2, n >= i ? "m" : "u");
      });
    if (t >= bulb && t < 117) s.art(bulbArt(on), 13, (t < bulb + 2 ? -4 : -6) + up);
    if (within(t, lit, 108) && t % 8 < 6) {
      const far = t % 8 < 3 ? 0 : 1;
      s.line(10 - far, -4, 9 - far, -4, "y");
      s.line(20 + far, -4, 21 + far, -4, "y");
      s.dot(10 - far, -7, "y");
      s.dot(20 + far, -7, "y");
      s.dot(10 - far, -1, "y");
      s.dot(20 + far, -1, "y");
    }
  },
};

// When each note appears, where, and in which color.
const TUNE: readonly (readonly [at: number, x: number, y: number, key: ColorKey])[] = [
  [2, -6, -1, "m"],
  [12, 21, -4, "h"],
  [22, -5, 0, "M"],
  [32, 22, -3, "m"],
  [42, -6, -1, "h"],
  [52, 21, -4, "M"],
  [62, -5, 0, "m"],
  [72, 22, -3, "h"],
  [81, -6, -1, "M"],
  [90, 22, -6, "m"],
];
/** Sways to a few drifting notes, takes four steps, turns around and hops. */
export const music: Play = {
  ticks: 116,
  draw(s, t) {
    const beat = Math.floor((t - 6) / 6);
    const on = beat >= 0 && beat < 16;
    const sway = on && beat < 12;
    const steps = within(beat, 4, 8);
    const j = jumps(t, [
      [82, 2, 5],
      [92, 3, 6],
    ]);
    s.buddy({
      x: steps ? [-1, -2, -1, 0][beat - 4] : 0,
      y: j.y,
      hx: sway ? (beat % 2 ? 1 : -1) : 0,
      head: j.head || (sway && (t - 6) % 6 > 2 ? 1 : 0),
      feet: j.air ? "air" : steps ? (beat % 2 ? "left" : "right") : "stand",
      flip: within(beat, 8, 12),
      look: within(t, 2, 6) ? [-2, -1] : [0, 0],
      eyes: on
        ? beat < 4 || within(beat, 8, 12)
          ? "closed"
          : "happy"
        : blinks(t, 109)
          ? "closed"
          : "open",
      blush: within(t, 8, 108),
    });
    TUNE.forEach(([at, x, y, key]) => {
      const age = t - at;
      if (!within(age, 0, 21)) return;
      const small = age < 3 || age >= 18;
      s.art(
        small ? [".a", "aa"] : NOTE,
        x + (small ? 1 : 0) + (Math.floor(age / 5) % 2),
        y - Math.floor(age / 3) + (small ? 2 : 0),
        { map: { a: key } },
      );
    });
  },
};

/** A butterfly settles on the horn; the buddy holds still, then hops after it. */
export const butterfly: Play = {
  ticks: 104,
  draw(s, t) {
    const [land, leave] = [34, 72];
    let [bx, by] = [0, -2];
    if (t < land) {
      bx = glide(t, 0, land, 25, 0, easeBoth);
      by = glide(t, 0, land, -27, -2, easeOut) + wave(t, 14, 3) * (t < land - 6 ? 1 : 0);
    } else if (t >= leave) {
      bx = glide(t, leave, leave + 26, 0, -26, easeIn);
      by = glide(t, leave, leave + 26, -2, -24, easeIn) + wave(t, 10, 1);
    }
    const seated = within(t, land, leave);
    const hop = jumps(t, [
      [84, 3, 7],
      [93, 2, 6],
    ]);
    s.buddy({
      y: hop.y,
      feet: hop.air ? "air" : "stand",
      head: seated
        ? step(t, [
            [land, 1],
            [land + 3, 0],
          ])
        : hop.head,
      look: seated ? [-2, within(t, 44, 66) ? 0 : -1] : t >= 100 ? [0, 0] : lookAt(bx, by),
      eyes: blinks(t, 14, 48, 52)
        ? "closed"
        : within(t, land, land + 8)
          ? "wide"
          : within(t, 56, leave) || (t >= 82 && t < 100)
            ? "happy"
            : "open",
      blush: within(t, 56, leave) || within(t, 82, 100),
    });
    const flap = seated
      ? within(t, 54, 66)
        ? Math.floor(t / 4) % 2
        : t % 16 < 4
          ? 1
          : 0
      : Math.floor(t / 2) % 2;
    s.art(BUTTERFLY[flap], bx - 4, by - 4);
  },
};

/** A camera pops up, the buddy strikes a pose, and its portrait develops on its head. */
export const portrait: Play = {
  ticks: 116,
  draw(s, t) {
    const camX = t < 100 ? glide(t, 0, 12, -42, -7, easeOut) : glide(t, 102, 114, -7, -42, easeIn);
    const bounce = within(t, 6, 9) ? -1 : 0;
    const flash = within(t, 46, 50);
    const out = t >= 58 && t < 102;
    const px = glide(t, 60, 70, -4, 10, linear);
    const py =
      t < 70 ? Math.round(4 - 12 * Math.sin(Math.min(1, (t - 58) / 12) * Math.PI * 0.62)) : -7;
    const flick = t >= 98 ? glide(t, 98, 104, 0, -14, easeIn) : 0;
    const hop = jump(t, 92, 1, 4);
    s.buddy({
      y: hop.y,
      head:
        step(t, [
          [0, 0],
          [26, -1],
          [30, -1],
          [46, 1],
          [50, 0],
          [70, 1],
          [73, 0],
          [92, 0],
        ]) || hop.head,
      look: step<Point>(t, [
        [0, [0, 0]],
        [8, [-2, 1]],
        [28, [-1, 0]],
        [54, [-2, 1]],
        [62, [-1, -2]],
        [90, [0, 0]],
      ]),
      eyes: within(t, 34, 46)
        ? "wink"
        : within(t, 46, 54)
          ? "squint"
          : blinks(t, 16, 55, 58)
            ? "closed"
            : within(t, 80, 106)
              ? "happy"
              : "open",
      blush: within(t, 34, 46) || within(t, 80, 106),
      flash: flash ? 0.65 : 0,
    });
    if (within(t, 36, 44)) s.spark(25, 4, t < 38 ? 0 : t < 42 ? 2 : 1);
    s.art(CAMERA, camX, 9 + bounce);
    if ([28, 34, 40].some((at) => within(t, at, at + 3))) s.dot(camX + 9, 11, "r");
    else s.dot(camX + 9, 11, "R");
    if (flash) {
      const r = t < 48 ? 5 : 3;
      s.ring(camX + 5, 13, 0, r, "w");
      [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
        [-1, -1],
        [1, -1],
      ].forEach(([dx, dy]) => {
        for (let i = r + 1; i < r + 4; i += 1) s.dot(camX + 5 + dx * i, 13 + dy * i, "z");
      });
    }
    if (out) s.art(photo(t < 76 ? "blank" : "buddy"), px, py + flick);
    if (within(t, 80, 96)) s.heart(21, glide(t, 80, 96, -3, -7, linear), true);
  },
};

/** A feather lands on the horn and tickles until it sneezes. */
export const sneeze: Play = {
  ticks: 92,
  draw(s, t) {
    const blast = 50;
    const fx =
      t < 26
        ? glide(t, 0, 26, 14, -1, linear) + wave(t, 13, 4)
        : t < blast
          ? -1
          : glide(t, blast, blast + 7, -1, -24, linear);
    const fy =
      t < 26 ? glide(t, 0, 26, -30, -2, linear) : t < blast ? -2 : -2 - wave(t - blast, 14, 5);
    const slide = step(t, [
      [0, 0],
      [blast, 2],
      [blast + 1, 4],
      [blast + 14, 3],
      [blast + 17, 2],
      [blast + 20, 1],
      [blast + 23, 0],
    ]);
    s.buddy({
      x: slide,
      head: step(t, [
        [0, 0],
        [34, -1],
        [38, 0],
        [41, -2],
        [44, -1],
        [46, -3],
        [blast, 2],
        [blast + 6, 1],
        [blast + 9, 0],
        [80, 0],
      ]),
      hx: step(t, [
        [0, 0],
        [46, 1],
        [blast, -1],
        [blast + 6, 0],
      ]),
      look:
        t < 34 ? lookAt(fx, fy) : within(t, 64, 72) ? [-2, 0] : within(t, 74, 82) ? [1, 0] : [0, 0],
      eyes:
        within(t, 34, 38) || within(t, 41, 44)
          ? "half"
          : within(t, 46, blast + 8)
            ? "squint"
            : blinks(t, 20, 60, 72, 84)
              ? "closed"
              : "open",
      brows: within(t, 34, 46) ? "worry" : null,
      blush: t >= blast && t < 88,
    });
    s.art(FEATHER, fx, fy + (within(t, 28, blast) ? (t % 8 < 4 ? 0 : -1) : 0));
    if (within(t, blast, blast + 9)) {
      const age = t - blast;
      [
        [0, 0],
        [1, -3],
        [1, 3],
        [3, -1],
        [3, 2],
      ].forEach(([lag, dy]) => {
        const x = -4 - age * 2 + lag;
        if (age < 7)
          s.art(age < 3 ? ["ll", "Ll"] : [".l", "L."], x, 3 + Math.round(dy * (0.5 + age / 5)));
      });
      s.puff(24, FLOOR, age - 1, 1);
    }
  },
};

/** Snow piles up on its head until it shivers and shakes it off. */
export const snowcap: Play = {
  ticks: 128,
  draw(s, t) {
    const shake = within(t, 86, 98);
    const shiver = within(t, 58, 84) && t % 8 < 4 ? (t % 2 ? 1 : 0) : 0;
    const x = shake ? (t % 2 ? 1 : -1) : shiver;
    const depth =
      t >= 90
        ? 0
        : step(t, [
            [0, 0],
            [18, 1],
            [38, 2],
            [58, 3],
          ]);
    const hop = jump(t, 106, 2, 6);
    if (t < 104) {
      for (let i = 0; i < 15; i += 1) {
        const age = t * 0.45 + scatter(i) * 26;
        if (t < 6 && age < 26) continue;
        const y = -8 + (age % 26);
        const fx =
          -6 + Math.floor(scatter(i + 20 + Math.floor(age / 26) * 9) * 34) + wave(t + i * 9, 30, 1);
        const land = fx >= 2 && fx <= 22 ? 0 - depth : FLOOR;
        if (y <= land && (t < 90 || y > (t - 90) * 2 - 8)) s.dot(fx, y, i % 3 ? "l" : "i");
      }
    }
    s.buddy({
      x,
      y: hop.y,
      feet: hop.air ? "air" : "stand",
      head: hop.head || (within(t, 58, 84) ? 1 : 0),
      look: within(t, 8, 26) ? [0, -2] : within(t, 42, 52) ? [0, -2] : [0, 0],
      eyes: shake
        ? "squint"
        : blinks(t, 28, 54, 102)
          ? "closed"
          : within(t, 62, 84)
            ? "half"
            : within(t, 106, 122)
              ? "happy"
              : "open",
      brows: within(t, 62, 84) ? "worry" : null,
      blush: within(t, 58, 122),
    });
    const lift = within(t, 58, 84) ? 1 : 0;
    if (depth) {
      const rows = [
        [3, 19],
        [5, 16],
        [8, 10],
      ].slice(0, depth);
      rows.forEach(([sx, w], i) => {
        s.rect(sx + x, 1 - i + lift, w, 1, i ? "l" : "L");
        if (i === depth - 1) s.rect(sx + 1 + x, 0 - i + lift, w - 2, 1, "w");
      });
      s.dot(22 + x, 2 + lift, "l");
      s.dot(6 + x, 2 + lift, "l");
      s.dot(13 + x, 2 + lift, "l");
      s.dot(14 + x, 2 + lift, "L");
    }
    if (within(t, 90, 101)) {
      const age = t - 90;
      for (let i = 0; i < 14; i += 1) {
        const dir = i % 2 ? 1 : -1;
        const fx = 12 + dir * (4 + (i % 7) + age * (0.5 + scatter(i) * 1.1));
        const fy = -1 - Math.round(age * 1.4 * scatter(i + 5) * 1.6) + Math.round(age * age * 0.16);
        s.dot(fx, Math.min(fy, FLOOR), i % 3 ? "l" : "i");
        if (age < 6) s.dot(fx + 1, Math.min(fy, FLOOR), "w");
      }
    }
  },
};
