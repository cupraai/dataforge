import { NIGHTCAP, HEADBAND_KNOT, CAT_LOAF, photo } from "./props";
import { art, type ColorKey, type Play, type Stage } from "./stage";
import { blinks, easeIn, glide, jumps, linear, step, wave, within } from "./timing";

// Activity while nothing runs: quiet loops for a panel that may stay open for hours.

const DREAM_CLOUD = art(`
  ....oooooo......
  ..oollllllooo...
  .ollllllllllloo.
  ollllllllllllllo
  ollllllllllllllo
  ollllllllllllllo
  ollllllllllllllo
  olllllllllllllLo
  .oLlllllllllLLo.
  ..ooLLoooLLLoo..
  ....oo...ooo....
`);
/** Breathes slowly and dreams of pictures. */
export const sleep: Play = {
  ticks: 176,
  loop: true,
  still: 100,
  draw(s, t) {
    const breath = t % 44 < 22 ? 0 : 1;
    const dream = within(t, 48, 142);
    const stir = within(t, 146, 152);
    s.buddy({
      head: breath,
      hx: stir ? (t % 4 < 2 ? 1 : 0) : 0,
      eyes: "closed",
      blush: within(t, 56, 146),
    });
    [2, 22, 154].forEach((at) => s.snore(23, -1, t - at));
    if (dream) {
      const age = t - 48;
      const drift = wave(t, 44, 1);
      if (age >= 2 && age < 92) s.box(25, -3, 3, 3, "l");
      if (age >= 5 && age < 90) s.box(27, -7 + (drift > 0 ? 1 : 0), 4, 4, "l");
      if (age >= 9 && age < 88) {
        const [x, y] = [31, -16 + drift];
        s.art(DREAM_CLOUD, x, y);
        const picture = age < 32 ? "hills" : age < 58 ? "sunset" : "face";
        const swap = [32, 58].some((at) => within(age, at - 2, at + 1)) || age < 13 || age > 84;
        if (!swap)
          s.art(
            photo(picture)
              .slice(1, 6)
              .map((row) => row.slice(1, 7)),
            x + 5,
            y + 3,
          );
      }
    }
  },
};

/** Sleeps in a nightcap, with a bubble that grows until it pops. */
export const slumber: Play = {
  ticks: 168,
  loop: true,
  still: 38,
  draw(s, t) {
    const breath = t % 56;
    const pop = 146;
    const inhale = breath < 28;
    const head = inhale ? 0 : 1;
    const size =
      t >= pop
        ? 0
        : t >= 112
          ? Math.min(6, 1 + Math.floor((t - 112) / 5))
          : Math.round(2.5 - 2.5 * Math.cos((breath / 56) * Math.PI * 2));
    s.buddy({
      head: within(t, pop, pop + 3) ? -1 : head,
      eyes: within(t, pop, pop + 4)
        ? "wide"
        : within(t, pop + 4, pop + 10)
          ? "half"
          : blinks(t, pop + 10)
            ? "closed"
            : within(t, pop + 12, pop + 15)
              ? "half"
              : "closed",
      blush: true,
      hats: [[9, -5, NIGHTCAP]],
    });
    if (size > 0) {
      const [cx, cy] = [8 - size, 9 + head];
      s.ring(cx, cy, 0, size + 0.4, "i");
      s.ring(cx, cy, size - 0.6, size + 0.4, "I");
      if (size > 2) {
        s.dot(cx - size / 2, cy - size / 2, "w");
        s.dot(cx - size / 2 + 1, cy - size / 2, "w");
      }
    }
    if (within(t, pop, pop + 5))
      [
        [-4, 4],
        [6, 3],
        [-5, 12],
        [5, 14],
        [-7, 8],
      ].forEach(([x, y]) => s.dot(x + (t - pop) * (x < 0 ? -1 : 1), y, "I"));
    if (t < pop) [6, 40, 74, 108].forEach((at, i) => s.snore(25 + (i % 2), 0, t - at));
  },
};

/** A cat sleeps on its head; now and then it checks that it is still there. */
export const catnap: Play = {
  ticks: 160,
  loop: true,
  still: 20,
  draw(s, t) {
    const breath = t % 40 < 20 ? 0 : 1;
    const awake = within(t, 84, 124);
    s.buddy({
      head: awake ? 0 : breath,
      look: within(t, 90, 110) ? [0, -2] : [0, 0],
      eyes: within(t, 84, 88)
        ? "half"
        : within(t, 88, 110)
          ? blinks(t, 96)
            ? "closed"
            : "open"
          : within(t, 110, 122)
            ? "happy"
            : "closed",
      blush: within(t, 106, 130),
    });
    const [x, y] = [5, -6 + (awake ? 0 : breath)];
    // The tail hangs over the edge and flicks.
    const flick = within(t % 80, 30, 36) || within(t % 80, 40, 44) ? 1 : 0;
    const swell = t % 32 < 16 ? 0 : 1;
    s.art(CAT_LOAF, x, y);
    // The back rises with each breath, and an ear twitches.
    if (swell) {
      s.rect(x + 9, y + 1, 5, 1, "j");
      s.rect(x + 9, y, 5, 1, "o");
    }
    if (within(t, 60, 64) || within(t, 104, 108)) {
      s.dot(x + 1, y, null);
      s.dot(x + 1, y + 1, "o");
    }
    s.rect(x + 16, y + 6, 3, 6, "o");
    s.rect(x + 17 + flick, y + 10, 3, 4, "o");
    s.rect(x + 17, y + 6, 1, 5, "j");
    s.dot(x + 17, y + 8, "J");
    s.dot(x + 18 + flick, y + 11, "j");
    s.dot(x + 18 + flick, y + 12, "J");
    [2, 42, 126].forEach((at) => s.snore(26, 2, t - at));
    [22, 62, 134].forEach((at) => {
      const age = t - at;
      if (within(age, 0, 20))
        s.art(
          age < 8 ? ["jj", "jj"] : ["jjj", ".j.", "jjj"],
          3 - Math.floor(age / 5),
          -8 - Math.floor(age / 4),
        );
    });
    if (within(t, 108, 122)) s.heart(24, glide(t, 108, 122, -4, -10, linear), true);
  },
};

const drawHeadband = (s: Stage, x: number, y: number, t: number) => {
  s.rect(x + 1, y + 4, 22, 1, "r");
  s.rect(x + 1, y + 4, 7, 1, "R");
  s.art(HEADBAND_KNOT[Math.floor(t / 4) % 2], x + 24, y + 3);
};
const PLATES: readonly (readonly [x: number, h: number, key: ColorKey, dark: ColorKey])[] = [
  [-11, 11, "r", "R"],
  [-8, 7, "I", "k"],
  [32, 11, "r", "R"],
  [29, 7, "I", "k"],
];
const drawBarbell = (s: Stage, y: number, bend: number) => {
  for (let x = -12; x <= 35; x += 1)
    s.rect(x, y + (x < -4 || x > 27 ? bend : 0), 1, 2, x % 2 ? "G" : "g");
  PLATES.forEach(([x, h, key, dark]) => {
    s.box(x, y + 1 - Math.floor(h / 2) + bend, 4, h, key);
    s.rect(x + 2, y + 2 - Math.floor(h / 2) + bend, 1, h - 2, dark);
  });
};
// Training while nothing trains.

/** Lifts a barbell three times; the third one takes everything it has. */
export const reps: Play = {
  ticks: 150,
  draw(s, t) {
    const drop = t < 14 ? glide(t, 4, 14, -34, -1, easeIn) : null;
    // How far the neck stretches: that is the whole lift.
    const lift = step(t, [
      [0, 0],
      [14, 2],
      [17, 1],
      [26, 0],
      [28, -2],
      [30, -3],
      [38, 0],
      [40, 1],
      [48, 0],
      [50, -2],
      [52, -3],
      [60, 0],
      [62, 1],
      [72, 0],
      [76, -1],
      [88, -2],
      [96, -3],
      [104, -3],
      [106, 0],
      [108, 0],
    ]);
    const strain = within(t, 72, 104);
    const shake = strain ? (t % 2 ? 1 : 0) : 0;
    const thrown = t >= 106;
    const hop = jumps(t, [
      [114, 3, 7],
      [124, 3, 7],
    ]);
    s.buddy({
      x: shake,
      y: hop.y,
      feet: hop.air ? "air" : "stand",
      head: hop.head || lift,
      heat: (row) =>
        strain && (t - 72) * 0.8 > 17 - row
          ? t > 92
            ? 2
            : 1
          : within(t, 104, 112) && row < 24 - (t - 102) * 2
            ? 1
            : 0,
      look: t < 14 ? [0, -2] : [0, 0],
      eyes:
        within(t, 14, 19) || strain
          ? "squint"
          : [28, 50].some((at) => within(t, at, at + 9))
            ? "squint"
            : within(t, 108, 142)
              ? within(t, 134, 142)
                ? "wink"
                : "happy"
              : blinks(t, 23, 44, 66, 146)
                ? "closed"
                : "open",
      brows: within(t, 20, 28) || within(t, 64, 72) ? "firm" : null,
      blush: t >= 28 && t < 144,
    });
    const slip =
      t < 6 ? glide(t, 0, 6, -30, 0, easeIn) : t >= 142 ? glide(t, 142, 149, 0, -30, easeIn) : 0;
    if (t > 0) drawHeadband(s, shake, hop.y + (hop.head || lift) - 1 + slip, t);
    const head = hop.head || lift;
    if (!thrown) {
      if (t >= 4)
        drawBarbell(s, drop ?? head - 1, [30, 52, 96].some((at) => within(t, at, at + 2)) ? 1 : 0);
    } else if (t < 118) {
      const p = t - 106;
      drawBarbell(s, -4 - p * 3, 0);
    }
    if (within(t, 28, 104))
      [0, 1].forEach((i) => {
        const age = (t + i * 11) % 22;
        if (age < 9 && (strain || i === 0)) s.sweat(i ? 26 : 3, 6 + Math.floor(age / 2));
      });
    if (within(t, 97, 116))
      [
        [-4, -8],
        [27, -8],
        [12, -12],
      ].forEach(([x, y], i) => s.spark(x, y, (t + i * 2) % 6 < 3 ? 1 : 0));
    if (within(t, 14, 20)) {
      s.landing(t - 14);
    }
  },
};
