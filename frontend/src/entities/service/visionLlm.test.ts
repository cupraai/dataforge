import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  fetchVisionLlmInfo,
  formatModelName,
  visionModelLabel,
  visionStatusDisplay,
  type VisionLlmInfo,
} from "./visionLlm";

const requestJsonMock = vi.fn<(...args: unknown[]) => unknown>();

vi.mock("@/shared/api/http", () => ({
  requestJson: (...args: unknown[]) => requestJsonMock(...args),
}));

const BASE_INFO: VisionLlmInfo = {
  model: "Qwen/Qwen4-35B-A3B",
  baseUrl: "http://127.0.0.1:8888/v1",
  servedModel: null,
  thinkingChoices: null,
  detail: null,
  reachable: true,
  loaded: true,
};

describe("fetchVisionLlmInfo", () => {
  afterEach(() => {
    requestJsonMock.mockReset();
  });

  it("reads the configured and served model with its thinking choices and loaded flag", async () => {
    requestJsonMock.mockResolvedValue({
      model: "qwen38",
      base_url: "http://127.0.0.1:8888/v1",
      served_model: "Qwen3.8-27B",
      thinking_choices: ["off", "low", "medium", "xhigh"],
      reachable: true,
      loaded: true,
    });

    await expect(fetchVisionLlmInfo()).resolves.toEqual({
      model: "qwen38",
      baseUrl: "http://127.0.0.1:8888/v1",
      servedModel: "Qwen3.8-27B",
      thinkingChoices: ["off", "low", "medium", "xhigh"],
      detail: null,
      reachable: true,
      loaded: true,
    });
    expect(requestJsonMock).toHaveBeenCalledWith("/api/system/vision-llm");

    await fetchVisionLlmInfo({ refresh: true });
    expect(requestJsonMock).toHaveBeenLastCalledWith("/api/system/vision-llm?refresh=true");
  });

  it("keeps a model that cannot think apart from one whose choices are unknown", async () => {
    requestJsonMock.mockResolvedValueOnce({ model: "plain", thinking_choices: ["off"] });
    requestJsonMock.mockResolvedValueOnce({
      model: "qwen38",
      detail: "The server did not answer",
      reachable: false,
      loaded: false,
    });

    await expect(fetchVisionLlmInfo()).resolves.toMatchObject({
      thinkingChoices: ["off"],
      loaded: true,
    });
    await expect(fetchVisionLlmInfo()).resolves.toMatchObject({
      model: "qwen38",
      servedModel: null,
      thinkingChoices: null,
      detail: "The server did not answer",
      reachable: false,
      loaded: false,
    });
  });
});

describe("formatModelName", () => {
  it("strips org/path prefixes and trailing GGUF markers while preserving tags", () => {
    expect(formatModelName("huihui-ai/Huihui-Muse-Glimmer-1.5-30B-abliterated-GGUF")).toBe(
      "Huihui-Muse-Glimmer-1.5-30B-abliterated",
    );
    expect(formatModelName("Qwen/Qwen4-35B-A3B")).toBe("Qwen4-35B-A3B");
    expect(formatModelName("unsloth/Qwen3.8-27B-GGUF:Q4_K_XL")).toBe("Qwen3.8-27B:Q4_K_XL");
    expect(formatModelName("hf.co/unsloth/Muse-Glimmer-1.5-30B-GGUF:UD-Q4_K_XL")).toBe(
      "Muse-Glimmer-1.5-30B:UD-Q4_K_XL",
    );
    expect(formatModelName("org/Model_gguf")).toBe("Model");
    expect(formatModelName("C:\\models\\Qwen3.8-27B-Q4_K_XL.gguf")).toBe("Qwen3.8-27B-Q4_K_XL");
    expect(formatModelName("/models/gemma-4-31B.GGUF")).toBe("gemma-4-31B");
    expect(formatModelName("/models/Qwen4-35B-GGUF.gguf")).toBe("Qwen4-35B");
  });

  it("keeps plain ids, colon tags, and degenerate names non-empty", () => {
    expect(formatModelName("qwen38")).toBe("qwen38");
    expect(formatModelName("gemma3:27b")).toBe("gemma3:27b");
    expect(formatModelName("/models/Qwen4-35B/")).toBe("Qwen4-35B");
    expect(formatModelName("GGUF")).toBe("GGUF");
    expect(formatModelName(".gguf")).toBe(".gguf");
    expect(formatModelName("-GGUF")).toBe("-GGUF");
    expect(formatModelName("   ")).toBe("");
  });
});

describe("visionModelLabel", () => {
  it("names the served model, else the configured id, in shortened form", () => {
    const info = { ...BASE_INFO, model: "Qwen/Qwen4-35B-A3B", baseUrl: "" };

    expect(visionModelLabel(info)).toBe("Qwen4-35B-A3B");
    expect(
      visionModelLabel({
        ...info,
        servedModel: "huihui-ai/Huihui-Muse-Glimmer-1.5-30B-abliterated-GGUF",
      }),
    ).toBe("Huihui-Muse-Glimmer-1.5-30B-abliterated");
    expect(visionModelLabel({ ...info, servedModel: "unsloth/Qwen3.8-27B-GGUF:Q4_K_XL" })).toBe(
      "Qwen3.8-27B:Q4_K_XL",
    );
  });

  it("shortens a GGUF file path to the file name", () => {
    const info = { ...BASE_INFO, model: "qwen38", baseUrl: "" };

    expect(visionModelLabel({ ...info, servedModel: "C:\\models\\Qwen3.8-27B-Q4_K_XL.gguf" })).toBe(
      "Qwen3.8-27B-Q4_K_XL",
    );
    expect(visionModelLabel({ ...info, servedModel: "/models/gemma-4-31B.GGUF" })).toBe(
      "gemma-4-31B",
    );
  });
});

describe("visionStatusDisplay", () => {
  it("reports checking before the first answer arrives", () => {
    expect(visionStatusDisplay(null)).toEqual({
      label: "Vision server",
      tone: "idle",
      tooltip: "Checking vision server...",
    });
  });

  it("reports offline instead of the configured model when unreachable", () => {
    const display = visionStatusDisplay({
      ...BASE_INFO,
      reachable: false,
      loaded: false,
      detail: "The server did not answer",
    });

    expect(display).toEqual({
      label: "Vision offline",
      tone: "bad",
      tooltip: "Vision server is offline (http://127.0.0.1:8888/v1)",
    });
    expect(display.label).not.toContain("Qwen");
  });

  it("reports no model loaded when the server lists no loaded model", () => {
    const empty = visionStatusDisplay({
      ...BASE_INFO,
      loaded: false,
      detail: "No model is loaded on the server",
    });
    const unloadedRouter = visionStatusDisplay({
      ...BASE_INFO,
      servedModel: "C:\\models\\Qwen4-35B.gguf",
      loaded: false,
      detail: null,
    });

    expect(empty).toEqual({
      label: "No model loaded",
      tone: "attn",
      tooltip: "No model is loaded on the server (http://127.0.0.1:8888/v1)",
    });
    expect(unloadedRouter).toEqual({
      label: "No model loaded",
      tone: "attn",
      tooltip: "No model loaded (http://127.0.0.1:8888/v1). Qwen4-35B loads on request.",
    });
  });

  it("reports Vision error for auth or HTTP errors instead of the configured model", () => {
    const display = visionStatusDisplay({
      ...BASE_INFO,
      loaded: false,
      detail: "The server refused the API key",
    });

    expect(display).toEqual({
      label: "Vision error",
      tone: "attn",
      tooltip: "The server refused the API key (http://127.0.0.1:8888/v1)",
    });
  });

  it("shows the shortened served model name only when reachable and loaded", () => {
    const fileDisplay = visionStatusDisplay({
      ...BASE_INFO,
      servedModel: "/models/gemma-4-31B.gguf",
      loaded: true,
    });

    expect(fileDisplay).toEqual({
      label: "gemma-4-31B",
      tone: "ok",
      tooltip: "gemma-4-31B is ready",
    });

    const repoDisplay = visionStatusDisplay({
      ...BASE_INFO,
      servedModel: "huihui-ai/Huihui-Muse-Glimmer-1.5-30B-abliterated-GGUF",
      loaded: true,
    });

    expect(repoDisplay).toEqual({
      label: "Huihui-Muse-Glimmer-1.5-30B-abliterated",
      tone: "ok",
      tooltip: "Huihui-Muse-Glimmer-1.5-30B-abliterated is ready",
    });

    const unloadedRepo = visionStatusDisplay({
      ...BASE_INFO,
      servedModel: "huihui-ai/Huihui-Muse-Glimmer-1.5-30B-abliterated-GGUF",
      loaded: false,
      detail: null,
    });

    expect(unloadedRepo).toEqual({
      label: "No model loaded",
      tone: "attn",
      tooltip:
        "No model loaded (http://127.0.0.1:8888/v1). Huihui-Muse-Glimmer-1.5-30B-abliterated loads on request.",
    });
  });
});
