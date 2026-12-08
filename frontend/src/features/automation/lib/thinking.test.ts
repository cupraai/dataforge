import { describe, expect, it } from "vite-plus/test";
import { supportedThinking } from "./thinking";

describe("supportedThinking", () => {
  const qwen38 = ["off", "low", "medium", "xhigh"] as const;
  const inkling = ["none", "low", "medium", "high", "max"] as const;
  const gemma = ["off", "on"] as const;

  it("keeps a choice the model offers", () => {
    expect(supportedThinking("medium", qwen38)).toBe("medium");
    expect(supportedThinking("off", gemma)).toBe("off");
  });

  it("uses the model's strongest choice in place of one it lacks", () => {
    expect(supportedThinking("high", qwen38)).toBe("xhigh");
    expect(supportedThinking("off", inkling)).toBe("max");
    expect(supportedThinking("none", gemma)).toBe("on");
    expect(supportedThinking("max", ["off"])).toBe("off");
  });

  it("keeps the remembered choice when there is nothing to choose from", () => {
    expect(supportedThinking("max", [])).toBe("max");
  });
});
