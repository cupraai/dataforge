import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { applyVideoEdit, cancelVideoEdit, transcodeVideo } from "./videoEdit";
import { postJson, requestJson } from "@/shared/api/http";
import { serverEventsTabId } from "@/shared/api/eventStream";
import type { VideoEditSpec } from "@/shared/types";
import { RESTING_EFFECTS } from "@/entities/edit/audioEffects";
import { RESTING_ADJUST } from "@/entities/edit/colorAdjust";

vi.mock("@/shared/api/http", () => ({
  requestJson: vi.fn<typeof requestJson>(),
  postJson: vi.fn<typeof postJson>(),
}));

const requestJsonMock = vi.mocked(requestJson);
const postJsonMock = vi.mocked(postJson);
const CLIP = "C:\\Photos\\clip.mp4";
const ENCODED = "C%3A%5CPhotos%5Cclip.mp4";

const SPEC: VideoEditSpec = {
  masks: [],
  trim_start: 1,
  trim_end: 4,
  crop: null,
  speed: 2,
  scale: 0.5,
  volume: 1,
  fade_in: 0,
  fade_out: 0,
  fade_curve: "equal_power",
  level: "unchanged",
  pitch: 0,
  audio_effects: { ...RESTING_EFFECTS },
  transcode: false,
  adjust: { ...RESTING_ADJUST },
};

beforeEach(() => {
  requestJsonMock.mockReset();
  requestJsonMock.mockResolvedValue({});
  postJsonMock.mockReset();
  postJsonMock.mockResolvedValue({});
});

describe("applyVideoEdit", () => {
  it("addresses the progress frames to this tab", async () => {
    await applyVideoEdit(CLIP, SPEC);

    const [url] = postJsonMock.mock.calls[0];
    expect(url).toContain(`tab=${encodeURIComponent(serverEventsTabId())}`);
  });
});

describe("transcodeVideo", () => {
  it("re-renders the file's current edit with the transcode flag set", async () => {
    requestJsonMock.mockResolvedValueOnce({
      path: CLIP,
      has_backup: true,
      spec: SPEC,
      frame_rate: 25,
    });

    await transcodeVideo(CLIP);

    expect(postJsonMock.mock.calls[0][1]).toEqual({ ...SPEC, transcode: true });
  });

  it("transcodes an unedited file from an empty spec", async () => {
    requestJsonMock.mockResolvedValueOnce({
      path: CLIP,
      has_backup: false,
      spec: null,
      frame_rate: 25,
    });

    await transcodeVideo(CLIP);

    expect(postJsonMock.mock.calls[0][1]).toMatchObject({
      trim_start: 0,
      trim_end: null,
      transcode: true,
    });
  });
});

describe("cancelVideoEdit", () => {
  it("posts to the cancel endpoint without waiting on a body", async () => {
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await cancelVideoEdit(CLIP);

    expect(fetchMock).toHaveBeenCalledWith(`/api/media/video-edit/cancel?path=${ENCODED}`, {
      method: "POST",
    });
  });
});
