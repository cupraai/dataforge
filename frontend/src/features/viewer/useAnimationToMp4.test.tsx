import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { convertAnimationToMp4, fetchAnimationToMp4State } from "@/features/viewer/animationToMp4";
import { useAnimationToMp4, type UseAnimationToMp4Options } from "./useAnimationToMp4";
import { AppProviders } from "@/test/AppProviders";
import { makeItem } from "@/test/galleryItemDialog";
import { HOME_PATH } from "@/test/fixtures";
import type { AnimationToMp4Response } from "@/shared/types";
import { installMockBackend } from "@/test/mockBackend";

vi.mock("@/features/viewer/animationToMp4", () => ({
  fetchAnimationToMp4State: vi.fn<typeof fetchAnimationToMp4State>(),
  convertAnimationToMp4: vi.fn<typeof convertAnimationToMp4>(),
}));

const fetchStateMock = vi.mocked(fetchAnimationToMp4State);
const convertMock = vi.mocked(convertAnimationToMp4);

const GIF = `${HOME_PATH}\\loop.gif`;
const MP4 = `${HOME_PATH}\\loop.mp4`;

const CONVERTED: AnimationToMp4Response = {
  path: MP4,
  size: 4096,
  modified_at: "2026-03-15T15:00:00.000Z",
  frame_rate: 24,
};

const wrapper = AppProviders;

function renderConversion(overrides: Partial<UseAnimationToMp4Options> = {}) {
  const onConverted = vi.fn<() => void | Promise<void>>();
  const initial: UseAnimationToMp4Options = {
    item: makeItem("loop.gif", { file: { media_type: "gif" } }),
    onConverted,
    ...overrides,
  };

  const view = renderHook((props: UseAnimationToMp4Options) => useAnimationToMp4(props), {
    wrapper,
    initialProps: initial,
  });

  return { ...view, onConverted, initial };
}

beforeEach(() => {
  fetchStateMock.mockReset().mockResolvedValue({ path: GIF, target: MP4, target_exists: false });
  convertMock.mockReset().mockResolvedValue(CONVERTED);
});

beforeEach(() => {
  installMockBackend();
});

describe("useAnimationToMp4", () => {
  it("converts straight away when nothing holds the name", async () => {
    const { result, onConverted } = renderConversion();

    act(() => result.current.convert());

    await waitFor(() => expect(convertMock).toHaveBeenCalledWith(GIF, false));
    expect(result.current.conflict).toBeNull();
    await waitFor(() => expect(onConverted).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.converting).toBe(false));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved loop.mp4 at 24 fps.");
  });

  it("asks before replacing an MP4 that already sits beside the GIF", async () => {
    fetchStateMock.mockResolvedValue({ path: GIF, target: MP4, target_exists: true });
    const { result } = renderConversion();

    act(() => result.current.convert());

    await waitFor(() => expect(result.current.conflict).toBe("loop.mp4"));
    expect(convertMock).not.toHaveBeenCalled();
    // The prompt is not work in flight: the button has to come back for the answer.
    expect(result.current.converting).toBe(false);
  });

  it("sends the overwrite only once the prompt is confirmed", async () => {
    fetchStateMock.mockResolvedValue({ path: GIF, target: MP4, target_exists: true });
    const { result, onConverted } = renderConversion();

    act(() => result.current.convert());
    await waitFor(() => expect(result.current.conflict).toBe("loop.mp4"));

    act(() => result.current.confirmOverwrite());

    await waitFor(() => expect(convertMock).toHaveBeenCalledWith(GIF, true));
    expect(result.current.conflict).toBeNull();
    await waitFor(() => expect(onConverted).toHaveBeenCalledTimes(1));
  });

  it("writes nothing when the prompt is dismissed", async () => {
    fetchStateMock.mockResolvedValue({ path: GIF, target: MP4, target_exists: true });
    const { result } = renderConversion();

    act(() => result.current.convert());
    await waitFor(() => expect(result.current.conflict).toBe("loop.mp4"));

    act(() => result.current.cancelOverwrite());

    expect(result.current.conflict).toBeNull();
    expect(convertMock).not.toHaveBeenCalled();
  });

  it("drops a pending prompt when the dialog moves to another item", async () => {
    fetchStateMock.mockResolvedValue({ path: GIF, target: MP4, target_exists: true });
    const { result, rerender, initial } = renderConversion();

    act(() => result.current.convert());
    await waitFor(() => expect(result.current.conflict).toBe("loop.mp4"));

    rerender({ ...initial, item: makeItem("second.gif", { file: { media_type: "gif" } }) });

    expect(result.current.conflict).toBeNull();
    // Confirming a prompt the user can no longer see must not write the file it named.
    act(() => result.current.confirmOverwrite());
    expect(convertMock).not.toHaveBeenCalled();
  });

  it("does not attach a late overwrite prompt to the item the dialog moved to", async () => {
    let release: (value: {
      path: string;
      target: string;
      target_exists: boolean;
    }) => void = () => {};
    fetchStateMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    const { result, rerender, initial } = renderConversion();

    act(() => result.current.convert());
    await waitFor(() => expect(fetchStateMock).toHaveBeenCalledWith(GIF));

    rerender({ ...initial, item: makeItem("second.gif", { file: { media_type: "gif" } }) });
    await act(async () => {
      release({ path: GIF, target: MP4, target_exists: true });
    });

    expect(result.current.conflict).toBeNull();
    act(() => result.current.confirmOverwrite());
    expect(convertMock).not.toHaveBeenCalled();
  });

  it("converts the item it was clicked on, even after the dialog advances", async () => {
    let release = () => {};
    convertMock.mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return CONVERTED;
    });

    const { result, rerender, initial } = renderConversion();

    act(() => result.current.convert());
    await waitFor(() => expect(convertMock).toHaveBeenCalledWith(GIF, false));

    rerender({ ...initial, item: makeItem("second.gif", { file: { media_type: "gif" } }) });
    await act(async () => {
      release();
    });

    expect(convertMock).toHaveBeenCalledTimes(1);
    expect(convertMock).toHaveBeenCalledWith(GIF, false);
  });

  it("ignores a second click while one conversion is still running", async () => {
    let release = () => {};
    convertMock.mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return CONVERTED;
    });

    const { result } = renderConversion();

    act(() => result.current.convert());
    await waitFor(() => expect(result.current.converting).toBe(true));
    act(() => result.current.convert());

    await act(async () => {
      release();
    });

    expect(convertMock).toHaveBeenCalledTimes(1);
  });

  it("reports a failed conversion and comes back out of the busy state", async () => {
    convertMock.mockRejectedValue(new Error("ffmpeg is required to convert a GIF"));
    const { result, onConverted } = renderConversion();

    act(() => result.current.convert());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not convert loop.gif: ffmpeg is required to convert a GIF",
    );
    await waitFor(() => expect(result.current.converting).toBe(false));
    expect(onConverted).not.toHaveBeenCalled();
  });

  it("reports a failure to read where the MP4 would land", async () => {
    fetchStateMock.mockRejectedValue(new Error("Media file not found"));
    const { result } = renderConversion();

    act(() => result.current.convert());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not convert loop.gif: Media file not found",
    );
    expect(convertMock).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.converting).toBe(false));
  });
});
