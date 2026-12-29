import { act, render, waitFor } from "@testing-library/react";
import { useQuery } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { applyServiceStatusEvent } from "@/entities/service/applyServiceStatusEvent";
import { comfyPresetsQueryOptions } from "@/entities/service/automationQueries";
import { SERVICE_POLL_MS } from "@/entities/service/servicePoll";
import { ServiceStatusSync } from "@/entities/service/ServiceStatusSync";
import { VISION_MODEL_QUERY_KEY, type VisionLlmInfo } from "@/entities/service/visionLlm";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import type { ComfyPresetsResponse } from "@/shared/types";
import { installFakeEventSource } from "@/test/fakeEventSource";
import { installMockBackend } from "@/test/mockBackend";
import { createTestQueryClient, queryWrapper } from "@/test/queryClient";

describe("applyServiceStatusEvent", () => {
  it("updates Vision and ComfyUI caches, ignores stale revisions, and invalidates active plans", () => {
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    queryClient.setQueryData<ComfyPresetsResponse>(comfyPresetsQueryOptions().queryKey, {
      presets: [],
      available: false,
      base_url: "http://127.0.0.1:9000",
    });

    applyServiceStatusEvent(queryClient, {
      type: "service_status",
      revision: 5,
      vision: {
        model: "qwen38",
        base_url: "http://127.0.0.1:8888/v1",
        served_model: "Qwen4-35B",
        thinking_choices: ["off", "on"],
        detail: null,
        reachable: true,
        loaded: true,
      },
      comfy: { available: true, base_url: "http://127.0.0.1:9000" },
    });

    expect(queryClient.getQueryData<VisionLlmInfo>(VISION_MODEL_QUERY_KEY)).toMatchObject({
      servedModel: "Qwen4-35B",
      reachable: true,
      loaded: true,
    });
    expect(
      queryClient.getQueryData<ComfyPresetsResponse>(comfyPresetsQueryOptions().queryKey),
    ).toMatchObject({ available: true });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["operations", "plan"],
      refetchType: "active",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["image-fill-presets"],
      refetchType: "active",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["comfy-loras"],
      refetchType: "active",
    });

    // Older revision is ignored.
    applyServiceStatusEvent(queryClient, {
      type: "service_status",
      revision: 4,
      vision: {
        model: "qwen38",
        base_url: "http://127.0.0.1:8888/v1",
        served_model: null,
        thinking_choices: null,
        detail: "The server did not answer",
        reachable: false,
        loaded: false,
      },
      comfy: { available: false, base_url: "http://127.0.0.1:9000" },
    });

    expect(queryClient.getQueryData<VisionLlmInfo>(VISION_MODEL_QUERY_KEY)?.reachable).toBe(true);
    expect(
      queryClient.getQueryData<ComfyPresetsResponse>(comfyPresetsQueryOptions().queryKey)
        ?.available,
    ).toBe(true);
  });
});

describe("ServiceStatusSync", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("refreshes ComfyUI presets globally on comfy_presets events", async () => {
    const backend = installMockBackend();
    const stream = installFakeEventSource();
    const { wrapper } = queryWrapper();

    function Reader() {
      useQuery(comfyPresetsQueryOptions());
      return null;
    }

    render(
      <ServerEventsProvider>
        <ServiceStatusSync />
        <Reader />
      </ServerEventsProvider>,
      { wrapper },
    );

    await waitFor(() =>
      expect(backend.requestsTo("/api/automation/comfy-process/presets").length).toBeGreaterThan(0),
    );
    const before = backend.requestsTo("/api/automation/comfy-process/presets").length;

    act(() => stream.push({ type: "comfy_presets" }));

    await waitFor(() =>
      expect(backend.requestsTo("/api/automation/comfy-process/presets").length).toBeGreaterThan(
        before,
      ),
    );
  });

  it("skips client polling while SSE is connected and falls back when disconnected", async () => {
    vi.useFakeTimers();
    const backend = installMockBackend();
    const stream = installFakeEventSource();
    const { wrapper } = queryWrapper();

    render(
      <ServerEventsProvider>
        <ServiceStatusSync />
      </ServerEventsProvider>,
      { wrapper },
    );

    act(() => stream.open());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    // Connected stream settles initial resync, then stays quiet.
    const connectedCalls = backend.requestsTo("/api/system/vision-llm").length;
    expect(connectedCalls).toBeGreaterThan(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SERVICE_POLL_MS * 3);
    });
    expect(backend.requestsTo("/api/system/vision-llm")).toHaveLength(connectedCalls);

    // Dropping the SSE stream enables fallback polling.
    act(() => stream.source().onerror?.());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SERVICE_POLL_MS + 100);
    });
    expect(backend.requestsTo("/api/system/vision-llm").length).toBeGreaterThan(connectedCalls);
  });
});
