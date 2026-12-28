import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { queryWrapper } from "@/test/queryClient";
import type { Job, OperationCatalogResponse, OperationPlan } from "@/shared/types";

const { postJsonMock, requestJsonMock } = vi.hoisted(() => ({
  postJsonMock: vi.fn<typeof postJson>(),
  requestJsonMock: vi.fn<typeof requestJson>(),
}));

vi.mock("@/shared/api/http", () => ({
  postJson: postJsonMock,
  requestJson: requestJsonMock,
}));

import type { postJson, requestJson } from "@/shared/api/http";
import {
  fetchOperationCatalog,
  planOperation,
  sampleOperation,
  startOperation,
} from "./operations";
import { operationCatalogById, useOperationCatalog } from "../operationCatalog";

const SAMPLE_CATALOG: OperationCatalogResponse = {
  operations: [
    {
      id: "trim_video",
      label: "Trim to length",
      undo_kind: "originals",
      undo_note: "Originals are kept",
      needs: null,
      step_eligible: true,
      step_last: false,
      has_sample: false,
      sample_mode: "none",
    },
    {
      id: "auto_caption",
      label: "Auto-caption",
      undo_kind: "undo",
      undo_note: "Can be undone from Activity",
      needs: "vision",
      step_eligible: true,
      step_last: false,
      has_sample: false,
      sample_mode: "none",
    },
  ],
};

describe("generic operations API client", () => {
  afterEach(() => {
    postJsonMock.mockReset();
    requestJsonMock.mockReset();
  });

  it("fetches /api/operations/catalog and forwards AbortSignal", async () => {
    requestJsonMock.mockResolvedValue(SAMPLE_CATALOG);
    const controller = new AbortController();

    const response = await fetchOperationCatalog(controller.signal);

    expect(response).toEqual(SAMPLE_CATALOG);
    expect(requestJsonMock).toHaveBeenCalledWith("/api/operations/catalog", {
      signal: controller.signal,
    });
  });

  it("posts typed settings and optional paths to plan, start, and sample endpoints", async () => {
    const plan: OperationPlan = {
      problem: null,
      files: [{ name: "clip.mp4", effect: "write", text: null }],
      legend: [{ key: "write", tone: "run", label: "Shorten", count: 1, active: true }],
      action_count: 1,
      makes: 0,
      generates: false,
      verb: null,
      note: null,
    };
    const job = { id: "job-trim-1", status: "queued" } as Job;
    postJsonMock.mockResolvedValueOnce(plan);
    postJsonMock.mockResolvedValueOnce(job);
    postJsonMock.mockResolvedValueOnce({ samples: [] });

    const controller = new AbortController();
    const planned = await planOperation(
      "trim_video",
      "C:\\Photos",
      { max_seconds: 5, keep: "start", reset_trim: false },
      ["C:\\Photos\\clip.mp4"],
      controller.signal,
    );
    expect(planned).toEqual(plan);
    expect(postJsonMock).toHaveBeenNthCalledWith(
      1,
      "/api/operations/trim_video/plan?path=C%3A%5CPhotos",
      {
        settings: { max_seconds: 5, keep: "start", reset_trim: false },
        paths: ["C:\\Photos\\clip.mp4"],
      },
      { signal: controller.signal },
    );

    const started = await startOperation("trim_video", "C:\\Photos", {
      max_seconds: 5,
      keep: "middle",
      reset_trim: false,
    });
    expect(started).toEqual(job);
    expect(postJsonMock).toHaveBeenNthCalledWith(
      2,
      "/api/operations/trim_video/start?path=C%3A%5CPhotos",
      {
        settings: { max_seconds: 5, keep: "middle", reset_trim: false },
      },
    );

    await sampleOperation(
      "edit_captions",
      "C:\\Photos",
      {
        thinking: "off",
        preserve_thinking: false,
        instruction: "Make concise",
        vision: false,
        sysprompt_placement: "off",
        backup: true,
      },
      undefined,
      controller.signal,
    );
    expect(postJsonMock).toHaveBeenNthCalledWith(
      3,
      "/api/operations/edit_captions/sample?path=C%3A%5CPhotos",
      {
        settings: {
          thinking: "off",
          preserve_thinking: false,
          instruction: "Make concise",
          vision: false,
          sysprompt_placement: "off",
          backup: true,
        },
      },
      { signal: controller.signal },
    );
  });

  it("samples resize originals through /api/operations/resize/sample", async () => {
    postJsonMock.mockResolvedValueOnce({
      sources: { "C:\\Photos\\a.jpg": { width: 3840, height: 2160, fit: null, scale: 0.5 } },
    });

    const sampled = await sampleOperation(
      "resize",
      "C:\\Photos",
      { megapixels: 1, multiple: 16, mode: "larger", frame_rate: null, reset_size: false },
      ["C:\\Photos\\a.jpg"],
    );

    expect(sampled.sources["C:\\Photos\\a.jpg"]?.width).toBe(3840);
    expect(postJsonMock).toHaveBeenCalledWith(
      "/api/operations/resize/sample?path=C%3A%5CPhotos",
      {
        settings: {
          megapixels: 1,
          multiple: 16,
          mode: "larger",
          frame_rate: null,
          reset_size: false,
        },
        paths: ["C:\\Photos\\a.jpg"],
      },
      { signal: undefined },
    );
  });

  it("loads and indexes operation catalog entries through useOperationCatalog", async () => {
    requestJsonMock.mockResolvedValue(SAMPLE_CATALOG);
    const { wrapper } = queryWrapper();

    const { result } = renderHook(() => useOperationCatalog(), { wrapper });

    await waitFor(() => expect(result.current.entries).toHaveLength(2));
    expect(result.current.byId.trim_video?.label).toBe("Trim to length");
    expect(result.current.byId.auto_caption?.needs).toBe("vision");
    expect(operationCatalogById(undefined)).toEqual({});
  });
});
