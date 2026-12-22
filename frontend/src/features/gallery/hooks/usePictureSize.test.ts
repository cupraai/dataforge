import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  PICTURE_SIZE_DEFAULT,
  PICTURE_SIZE_MAX,
  PICTURE_SIZE_MIN,
  usePictureSize,
} from "./usePictureSize";

describe("usePictureSize", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("defaults to 268px and clamps persisted updates to 150–460px", () => {
    const { result } = renderHook(() => usePictureSize());
    expect(result.current.pictureSize).toBe(PICTURE_SIZE_DEFAULT);

    act(() => result.current.setPictureSize(320));
    expect(result.current.pictureSize).toBe(320);
    expect(localStorage.getItem("gallery-picture-size")).toBe("320");

    act(() => result.current.setPictureSize(999));
    expect(result.current.pictureSize).toBe(PICTURE_SIZE_MAX);

    act(() => result.current.setPictureSize(20));
    expect(result.current.pictureSize).toBe(PICTURE_SIZE_MIN);
  });

  it("restores a stored valid width and falls back on corrupt storage", () => {
    localStorage.setItem("gallery-picture-size", "340");
    const first = renderHook(() => usePictureSize());
    expect(first.result.current.pictureSize).toBe(340);

    localStorage.setItem("gallery-picture-size", "not-a-number");
    const second = renderHook(() => usePictureSize());
    expect(second.result.current.pictureSize).toBe(PICTURE_SIZE_DEFAULT);
  });
});
