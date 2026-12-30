import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { StatusBar } from "@/app/components/StatusBar";
import { ServiceStatusSync } from "@/entities/service/ServiceStatusSync";
import { ServerEventsProvider } from "@/shared/events/ServerEventsProvider";
import { NotificationsProvider } from "@/shared/notifications/NotificationsProvider";
import { installFakeEventSource } from "@/test/fakeEventSource";
import { installMockBackend } from "@/test/mockBackend";
import { queryWrapper } from "@/test/queryClient";

function renderStatusBar() {
  const onOpenActivity = vi.fn<() => void>();
  const onOpenSettingsPage = vi.fn<() => void>();
  const view = render(
    <ServerEventsProvider>
      <NotificationsProvider>
        <ServiceStatusSync />
        <StatusBar
          totalFiles={4}
          visibleFiles={4}
          captionedCount={2}
          onOpenActivity={onOpenActivity}
          onOpenSettingsPage={onOpenSettingsPage}
        />
      </NotificationsProvider>
    </ServerEventsProvider>,
    { wrapper: queryWrapper().wrapper },
  );
  return { ...view, onOpenActivity, onOpenSettingsPage };
}

describe("StatusBar", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows Vision offline instead of the configured model when the vision server is down", async () => {
    installMockBackend({ visionUnreachable: true, comfyUnreachable: true });
    installFakeEventSource();

    renderStatusBar();

    const visionButton = await screen.findByRole("button", { name: "Vision offline" });
    expect(visionButton.querySelector(".status-bar__dot--bad")).toBeInTheDocument();
    expect(screen.queryByText("qwen38")).toBeNull();

    const comfyButton = screen.getByRole("button", { name: "ComfyUI" });
    expect(comfyButton.querySelector(".status-bar__dot--idle")).toBeInTheDocument();
  });

  it("shows No model loaded when the vision server answers with no resident model", async () => {
    installMockBackend({
      visionServedModel: null,
      visionLoaded: false,
      visionDetail: "No model is loaded on the server",
    });
    installFakeEventSource();

    renderStatusBar();

    const visionButton = await screen.findByRole("button", { name: "No model loaded" });
    expect(visionButton.querySelector(".status-bar__dot--attn")).toBeInTheDocument();
    expect(screen.queryByText("qwen38")).toBeNull();
  });

  it("shows No model loaded for an unloaded router model instead of the configured model", async () => {
    installMockBackend({
      visionServedModel: "qwen38",
      visionLoaded: false,
      visionDetail: null,
    });
    installFakeEventSource();

    renderStatusBar();

    const visionButton = await screen.findByRole("button", { name: "No model loaded" });
    expect(visionButton.querySelector(".status-bar__dot--attn")).toBeInTheDocument();
  });

  it("updates Vision and ComfyUI status live over SSE without re-fetching", async () => {
    const backend = installMockBackend({
      visionUnreachable: true,
      comfyUnreachable: true,
    });
    const stream = installFakeEventSource();

    renderStatusBar();

    expect(await screen.findByRole("button", { name: "Vision offline" })).toBeInTheDocument();
    const initialVisionCalls = backend.requestsTo("/api/system/vision-llm").length;
    const initialComfyCalls = backend.requestsTo("/api/automation/comfy-process/presets").length;

    act(() =>
      stream.push({
        type: "service_status",
        revision: 10,
        vision: {
          model: "qwen38",
          base_url: "http://127.0.0.1:8888/v1",
          served_model: "C:\\models\\Qwen4-35B.gguf",
          thinking_choices: ["off", "low"],
          detail: null,
          reachable: true,
          loaded: true,
        },
        comfy: { available: true, base_url: "http://127.0.0.1:9000" },
      }),
    );

    const readyVision = await screen.findByRole("button", { name: "Qwen4-35B" });
    expect(readyVision.querySelector(".status-bar__dot--ok")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "ComfyUI" }).querySelector(".status-bar__dot--ok"),
    ).toBeInTheDocument();

    // Pushed frames update cache directly instead of hitting REST endpoints again.
    expect(backend.requestsTo("/api/system/vision-llm")).toHaveLength(initialVisionCalls);
    expect(backend.requestsTo("/api/automation/comfy-process/presets")).toHaveLength(
      initialComfyCalls,
    );
  });

  it("shows the shortened vision model name without namespace or GGUF suffix", async () => {
    installMockBackend({
      visionServedModel: "huihui-ai/Huihui-Muse-Glimmer-1.5-30B-abliterated-GGUF",
      visionLoaded: true,
    });
    installFakeEventSource();

    renderStatusBar();

    const visionButton = await screen.findByRole("button", {
      name: "Huihui-Muse-Glimmer-1.5-30B-abliterated",
    });
    expect(visionButton.querySelector(".status-bar__dot--ok")).toBeInTheDocument();
    expect(screen.queryByText(/huihui-ai\//)).toBeNull();
    expect(screen.queryByText(/-GGUF/)).toBeNull();
  });

  it("shows Folder unavailable instead of 0 files and Empty folder when the folder is missing", () => {
    installMockBackend();
    installFakeEventSource();

    render(
      <ServerEventsProvider>
        <NotificationsProvider>
          <StatusBar
            folderNotFound
            totalFiles={0}
            visibleFiles={0}
            captionedCount={0}
            onOpenActivity={vi.fn<() => void>()}
            onOpenSettingsPage={vi.fn<() => void>()}
          />
        </NotificationsProvider>
      </ServerEventsProvider>,
      { wrapper: queryWrapper().wrapper },
    );

    const status = screen.getByRole("contentinfo", { name: "Status" });
    expect(status).toHaveTextContent("Folder unavailable");
    expect(status).not.toHaveTextContent("0 files");
    expect(status).not.toHaveTextContent("Empty folder");
  });
});
