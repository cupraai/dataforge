import { describe, expect, it } from "vite-plus/test";
import { makeClip, makeProject, makeTrack } from "@/test/videoProject";
import { clipAtPoint } from "./pictureHit";
import { drawnBounds, type TitleBox } from "./titleBox";
import type { Clip } from "./timeline";

const words = makeClip("words", "v2", 0, 4, {
  kind: "title",
  source_id: null,
  title: {
    text: "Hello",
    size: 0.1,
    color: "#ffffff",
    align: "center",
    x: 0.5,
    y: 0.2,
    outline: 0,
    outline_color: "#000000",
  },
});
const box: TitleBox = { left: -0.2, right: 0.2, top: -0.05, bottom: 0.05 };
const boxOf = () => box;
const at = (clips: Clip[], x: number, y: number, tracks = makeProject().tracks) =>
  clipAtPoint(makeProject({ clips, tracks }), 1, { x, y }, boxOf)?.id;

describe("clipAtPoint", () => {
  const picture = makeClip("picture", "v1", 0, 4);

  it("takes the title where its text is, and the picture beside it", () => {
    expect(at([picture, words], 0.6, 0.2)).toBe("words");
    expect(at([picture, words], 0.8, 0.2)).toBe("picture");
    expect(at([words], 0.8, 0.2)).toBeUndefined();
  });

  it("follows a picture that is smaller, elsewhere and turned", () => {
    // Half as wide and high; its center a quarter right. Turned upright, it is narrow and tall.
    const moved = {
      ...picture,
      transform: { x: 0.25, y: 0, scale: 0.5, rotation: 90, opacity: 1 },
    };
    expect(at([moved], 0.75, 0.1)).toBe("picture");
    expect(at([moved], 0.55, 0.5)).toBeUndefined();
  });

  it("passes over what is locked or cannot be seen", () => {
    const tracks = [makeTrack("v2", "video", { locked: true }), makeTrack("v1", "video")];
    expect(at([picture, words], 0.5, 0.2, tracks)).toBe("picture");
    const clear = { ...picture, transform: { ...picture.transform, opacity: 0 } };
    expect(at([clear], 0.5, 0.5)).toBeUndefined();
  });
});

describe("drawnBounds", () => {
  it("frames the letters and leaves the soft edge out", () => {
    const data = new Uint8ClampedArray(4 * 3 * 4);
    const paint = (x: number, y: number, alpha: number) => (data[(y * 4 + x) * 4 + 3] = alpha);
    paint(0, 0, 5);
    paint(1, 1, 255);
    paint(2, 2, 200);

    expect(drawnBounds(data, 4, 3)).toEqual({ left: 1, top: 1, right: 3, bottom: 3 });
    expect(drawnBounds(new Uint8ClampedArray(16), 2, 2)).toBeNull();
  });
});
