import { HAMMER, HAMMER_UP, PENCIL } from "./props";
import { FLOOR, type Play } from "./stage";
import { blinks, easeIn, easeOut, glide, within } from "./timing";

/** Two taps and a big blow of the hammer on its head, twice. */
export const shift: Play = {
  ticks: 86,
  draw(s, t) {
    const [strong, hits] = [
      [32, 66],
      [12, 20, 32, 46, 54, 66],
    ];
    const at = hits.find((hit) => within(t, hit, hit + 4));
    const age = at === undefined ? -1 : t - at;
    const big = at !== undefined && strong.includes(at);
    const wind = strong.some((hit) => within(t, hit - 6, hit));
    const breather = within(t, 37, 43) || within(t, 71, 81);
    // It ducks under every blow, which keeps the hammer inside the sidebar.
    const head = age >= 0 ? (age < 2 ? (big ? 2 : 1) : big && age === 2 ? 1 : 0) : wind ? -1 : 0;
    s.buddy({
      head,
      look: age >= 0 || breather || t < 3 || t > 70 ? [0, 0] : [1, -2],
      eyes:
        age >= 0
          ? big
            ? "squint"
            : "closed"
          : breather
            ? "happy"
            : blinks(t, 9, 83)
              ? "closed"
              : "open",
      blush: t >= 32 && t < 82,
    });
    if (age >= 0) {
      s.art(HAMMER, 9, head - 6);
      s.burst(12, head, age, big ? 2 : 1.3);
    } else if (within(t, 2, 80)) {
      const away =
        t < 9 ? glide(t, 2, 9, -16, 0, easeOut) : t >= 71 ? glide(t, 71, 79, 0, -18, easeIn) : 0;
      s.art(
        HAMMER_UP,
        15,
        -9 + away + (wind ? -2 : hits.includes(t + 1) || hits.includes(t + 2) ? -1 : 0),
      );
    }
    if (big) {
      s.landing(age);
    }
    [36, 70].forEach((from) => {
      if (within(t, from, from + 9)) s.sweat(25, 4 + Math.floor((t - from) / 3));
    });
  },
};

const CARDS = [
  ["iiiizzii", "iiiizzii", "eeEEeeee", "eeEEeeee"],
  ["hhVVVVhh", "hhVVVVhh", "nnttttnn", "nnttttnn"],
];
/** A pencil writes captions under two pictures while the buddy reads along. */
export const scribe: Play = {
  ticks: 100,
  draw(s, tick) {
    const t = Math.min(95, Math.max(0, tick - 2));
    const beat = tick >= 98 ? 0 : t % 48;
    const second = t >= 48;
    const slide =
      beat < 6
        ? glide(beat, 0, 6, 14, 0, easeOut)
        : beat >= 42
          ? glide(beat, 42, 47, 0, -36, easeIn)
          : 0;
    const [cx, cy] = [-7 + (beat < 6 ? 0 : slide), 5 + (beat < 6 ? slide : 0)];
    const write = within(beat, 8, 36);
    const [line, at] = [Math.floor((beat - 8) / 14), ((beat - 8) % 14) / 14];
    s.buddy({
      head: within(beat, 38, 40) ? 1 : 0,
      look: tick < 4 || tick >= 96 ? [0, 0] : write ? [-2, 1] : [-1, 1],
      eyes: blinks(t, 26, 70) ? "closed" : within(beat, 37, 46) ? "happy" : "open",
      blush: within(beat, 37, 46),
    });
    if (tick < 3 || tick >= 97) return;
    s.floor = FLOOR + 1; // The card rises out of the floor.
    s.box(cx, cy, 12, 13, "l");
    s.art(CARDS[second ? 1 : 0], cx + 2, cy + 2);
    [0, 1].forEach((row) => {
      const long = row ? 5 : 8;
      const done =
        beat >= 36 || line > row ? long : line === row && write ? Math.ceil(at * long) : 0;
      if (done > 0) s.rect(cx + 2, cy + 8 + row * 2, done, 1, "k");
    });
    s.floor = null;
    if (write)
      s.art(
        PENCIL,
        cx + 2 + Math.round(at * (line ? 5 : 8)),
        cy + line * 2 + (Math.floor(beat / 2) % 2),
      );
    else if (within(beat, 36, 42)) s.art(PENCIL, cx + 9, cy - 1 - (beat - 36));
    if (within(beat, 37, 44)) s.spark(cx + 11, cy, beat < 39 ? 0 : 1);
  },
};
