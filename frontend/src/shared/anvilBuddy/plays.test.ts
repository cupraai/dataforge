import { describe, expect, it } from "vite-plus/test";
import rootTokens from "@/styles/tokens/_root.scss?raw";
import { ANVIL_BUDDY_PLAYS } from "./plays";
import { COLOR_TOKENS, FLOOR, Stage, STAGE, type Play } from "./stage";
import { glide, jump, step } from "./timing";

const PLAYS: [string, Play][] = Object.entries(ANVIL_BUDDY_PLAYS);

function drawn(play: Play, tick: number): Stage {
  const stage = new Stage();
  play.draw(stage, tick);
  return stage;
}

describe("the plays", () => {
  it("have a token for every color", () => {
    for (const token of Object.values(COLOR_TOKENS)) {
      expect(rootTokens).toContain(`--anvil-buddy-${token}: #`);
    }
  });

  // The drawings are strings, so a mistyped letter passes the type check.
  it.each(PLAYS)("%s draws only known colors on every tick", (_, play) => {
    const unknown = new Set<string>();
    for (let tick = 0; tick < play.ticks; tick += 1) {
      for (const key of drawn(play, tick).pixels) {
        if (key !== null && !(key in COLOR_TOKENS)) unknown.add(key);
      }
    }
    expect([...unknown]).toEqual([]);
  });

  it("clear their props before a one-shot ends", () => {
    // Left of x -7 the sidebar shows nothing, so a prop may still be there.
    const count = (stage: Stage) =>
      stage.pixels.filter((key, index) => key !== null && (index % STAGE.w) + STAGE.x >= -7).length;
    const resting = count(drawn({ ticks: 1, draw: (stage) => stage.buddy() }, 0));
    const cluttered = PLAYS.filter(
      ([, play]) => !play.loop && count(drawn(play, play.ticks - 1)) > resting + 8,
    );
    expect(cluttered.map(([name]) => name)).toEqual([]);
  });
});

describe("Stage", () => {
  const at = (x: number, y: number) => (y - STAGE.y) * STAGE.w + x - STAGE.x;

  it("drops pixels outside itself and below its floor", () => {
    const stage = new Stage();
    stage.dot(STAGE.x - 1, 0, "o");
    stage.dot(0, STAGE.y + STAGE.h, "o");
    stage.floor = FLOOR;
    stage.dot(0, FLOOR + 1, "o");
    expect(stage.pixels.every((key) => key === null)).toBe(true);
    stage.dot(0, FLOOR, "o");
    expect(stage.pixels[at(0, FLOOR)]).toBe("o");
  });

  it("heats and lights the steel but not its outline", () => {
    const stage = new Stage();
    stage.buddy({ heat: () => 2, flash: 0.5 });
    expect(stage.pixels[at(10, 2)]).toBe("s2");
    expect(stage.light[at(10, 2)]).toBe(0.5);
    expect(stage.pixels[at(10, 1)]).toBe("o");
    expect(stage.light[at(10, 1)]).toBe(0);
  });
});

describe("the timing helpers", () => {
  it("steps to the last key reached and glides on whole pixels", () => {
    const keys = [
      [0, "a"],
      [4, "b"],
    ] as const;
    expect([step<string>(3, keys), step<string>(4, keys)]).toEqual(["a", "b"]);
    expect([0, 5, 10, 20].map((t) => glide(t, 0, 10, 0, 7))).toEqual([0, 4, 7, 7]);
  });

  it("crouches before a jump and squashes after it", () => {
    expect(jump(8, 10, 4, 7)).toEqual({ y: 0, head: 1, air: false });
    expect(jump(13, 10, 4, 7)).toEqual({ y: -4, head: -1, air: true });
    expect(jump(17, 10, 4, 7)).toEqual({ y: 0, head: 1, air: false });
    expect(jump(19, 10, 4, 7)).toEqual({ y: 0, head: 0, air: false });
  });
});
