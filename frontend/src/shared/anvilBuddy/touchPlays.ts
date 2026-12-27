import { FLOOR, type Play } from "./stage";
import { blinks, jumps, step, within } from "./timing";

/** Squashed, with sparks. Then it looks up to see what hit it, and smiles. */
export const bonk: Play = {
  ticks: 32,
  draw(s, t) {
    s.buddy({
      head: step(t, [
        [0, 2],
        [2, 1],
        [4, -1],
        [6, 0],
        [9, 1],
        [11, 0],
        [24, -1],
        [26, 0],
      ]),
      hx: step(t, [
        [0, 0],
        [4, 1],
        [6, -1],
        [8, 0],
      ]),
      look: within(t, 11, 24) ? [0, -2] : [0, 0],
      eyes:
        t < 9 ? "squint" : blinks(t, 16) ? "closed" : t < 24 ? "open" : t < 30 ? "happy" : "open",
      blush: t < 30,
    });
    if (t < 6) s.blow(Math.floor(t / 1.6));
  },
};

/** Stretches up to see who is there, blinks, and gives a tiny hop. */
export const perk: Play = {
  ticks: 20,
  draw(s, t) {
    const hop = jumps(t, [[10, 1, 4]]);
    s.buddy({
      y: hop.y,
      head:
        hop.head ||
        step(t, [
          [0, -1],
          [1, -2],
          [5, -1],
          [7, 0],
        ]),
      look: t < 7 ? [0, -1] : [0, 0],
      eyes: t < 5 ? "tall" : within(t, 5, 7) ? "closed" : within(t, 9, 17) ? "happy" : "open",
      blush: within(t, 7, 18),
    });
    if (within(t, 1, 5)) {
      const far = t > 2 ? 1 : 0;
      s.line(6 - far, -4 - far, 7 - far, -3 - far, "z");
      s.line(14, -5 - far, 14, -4 - far, "z");
      s.line(22 + far, -4 - far, 21 + far, -3 - far, "z");
    }
  },
};

// The lids, tick by tick.
const BLINK = ["half", "closed", "closed", "half"] as const;
const BLINK_TWICE = [...BLINK, "open", ...BLINK] as const;
/** One soft blink. */
export const blink: Play = {
  ticks: 7,
  draw(s, t) {
    s.buddy({ eyes: BLINK[t] ?? "open" });
  },
};

/** Two soft blinks, with a nod on the second. */
export const blinkTwice: Play = {
  ticks: 14,
  draw(s, t) {
    s.buddy({ head: within(t, 6, 9) ? 1 : 0, eyes: BLINK_TWICE[t] ?? "open" });
  },
};

/** Squashed flat as a pancake, then it springs up tall and wobbles back into shape. */
export const boing: Play = {
  ticks: 26,
  draw(s, t) {
    const flatten = within(t, 0, 4);
    const y = step(t, [
      [0, 0],
      [6, -1],
      [7, -3],
      [9, -4],
      [11, -3],
      [12, -1],
      [13, 0],
    ]);
    s.buddy({
      y,
      flatten,
      feet: y < 0 ? "air" : "stand",
      head: flatten
        ? 1
        : step(t, [
            [4, -1],
            [5, -3],
            [8, -2],
            [11, -1],
            [13, 2],
            [15, 0],
            [17, 1],
            [19, 0],
          ]),
      hx: step(t, [
        [0, 0],
        [13, 0],
        [15, 1],
        [17, -1],
        [19, 0],
      ]),
      eyes: t < 13 ? "squint" : t < 23 ? "happy" : "open",
      blush: t >= 4 && t < 23,
    });
    s.burst(4, 3, t, 1);
    s.burst(21, 3, t, 1);
    s.puff(8, FLOOR, t, -1);
    s.puff(24, FLOOR, t, 1);
    s.landing(t - 13);
  },
};

/** Sees stars circling its head. */
export const dizzy: Play = {
  ticks: 62,
  draw(s, t) {
    const orbit = (back: boolean) => {
      if (t >= 48) return;
      for (let i = 0; i < 3; i += 1) {
        const a = (t / 16 + i / 3) * Math.PI * 2;
        if (Math.sin(a) < 0 !== back) continue;
        const [x, y] = [Math.round(14 + Math.cos(a) * 11), Math.round(-3 + Math.sin(a) * 2)];
        s.spark(x, y, back ? 0 : 1);
      }
    };
    orbit(true);
    const lean = t < 46 ? [0, 1, 1, 0, -1, -1][Math.floor(t / 4) % 6] : 0;
    const shake = within(t, 48, 54) ? (t % 2 ? 1 : -1) : 0;
    s.buddy({
      hx: lean,
      x: shake,
      head: within(t, 0, 2) ? 2 : Math.floor(t / 6) % 2 && t < 46 ? 1 : 0,
      eyes:
        t < 46
          ? Math.floor(t / 5) % 2
            ? "dizzy"
            : "dizzier"
          : within(t, 46, 54)
            ? "squint"
            : blinks(t, 56)
              ? "closed"
              : "open",
      blush: t < 58,
    });
    orbit(false);
  },
};

/** Leans into the pointer with its eyes closed, and little hearts. */
export const petting: Play = {
  ticks: 64,
  loop: true,
  still: 34,
  draw(s, t) {
    const lean = [0, 1, 1, 0, 0, -1, -1, 0][Math.floor(t / 8) % 8];
    s.buddy({
      hx: lean,
      head: Math.floor(t / 8) % 2 ? 1 : 0,
      x: t % 16 < 5 && t % 2 ? 1 : 0,
      eyes: within(t, 28, 48) ? "happy" : "closed",
      blush: true,
    });
    [
      [1, 0],
      [20, 20],
      [9, 42],
    ].forEach(([x, at]) => {
      const age = (t - at + 64) % 64;
      if (age < 26)
        s.heart(x + (Math.floor(age / 6) % 2), -2 - Math.floor(age / 5), age < 6 || age > 21);
    });
  },
};
