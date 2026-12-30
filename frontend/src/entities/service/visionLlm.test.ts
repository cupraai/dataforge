import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  fetchVisionLlmInfo,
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

describe("visionModelLabel", () => {
  it("names the served model, else the configured id", () => {
    const info = { ...BASE_INFO, model: "qwen38", baseUrl: "" };

    expect(visionModelLabel(info)).toBe("qwen38");
    expect(visionModelLabel({ ...info, servedModel: "unsloth/Qwen3.8-27B-GGUF:Q4_K_XL" })).toBe(
      "unsloth/Qwen3.8-27B-GGUF:Q4_K_XL",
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
    const display = visionStatusDisplay({
      ...BASE_INFO,
      servedModel: "/models/gemma-4-31B.gguf",
      loaded: true,
    });

    expect(display).toEqual({
      label: "gemma-4-31B",
      tone: "ok",
      tooltip: "gemma-4-31B is ready",
    });
  });
});
