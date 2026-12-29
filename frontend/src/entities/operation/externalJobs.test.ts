import { describe, expect, it } from "vite-plus/test";
import { externalJob } from "@/test/fixtures";
import {
  externalJobKey,
  externalJobProgressPercent,
  externalJobRemainingTimeLabel,
  externalJobShowsSamples,
  externalJobStatusLabel,
  formatExternalTrainerNames,
  summarizeExternalTrainers,
} from "./externalJobs";
import { trainingRemainingTimeLabel } from "./jobs";

const runningJob = externalJob({ step: 100, total_steps: 200, seconds_per_step: 2 });

describe("externalJobs utils", () => {
  it("computes progress percent from steps", () => {
    expect(externalJobProgressPercent(runningJob)).toBe(50);
    expect(externalJobProgressPercent({ ...runningJob, total_steps: null })).toBe(0);
  });

  it("estimates remaining time from speed and steps, only while running", () => {
    expect(externalJobRemainingTimeLabel(runningJob)).toBe("~4 min left");
    expect(externalJobRemainingTimeLabel({ ...runningJob, status: "paused" })).toBeNull();
    expect(trainingRemainingTimeLabel(100, 200, 2)).toBe("~4 min left");
    expect(trainingRemainingTimeLabel(190, 200, 2)).toBe("<1 min left");
  });

  it("gives every status a readable label, not the raw value", () => {
    expect(externalJobStatusLabel(runningJob)).toBe("Running");
    expect(externalJobStatusLabel({ ...runningJob, status: "queued" })).toBe("Queued");
    expect(externalJobStatusLabel({ ...runningJob, status: "paused" })).toBe("Paused");
    expect(externalJobStatusLabel({ ...runningJob, status: "saving" })).toBe("Saving checkpoint");
    expect(externalJobStatusLabel({ ...runningJob, status: "stopping" })).toBe("Stopping");
  });

  it("says what a stop asked for here does before the trainer reports it", () => {
    expect(externalJobStatusLabel(runningJob, true)).toBe("Saving checkpoint");
    expect(externalJobStatusLabel({ ...runningJob, stop_saves_checkpoint: false }, true)).toBe(
      "Stopping",
    );
    expect(externalJobStatusLabel({ ...runningJob, status: "stopping" }, true)).toBe("Stopping");
  });

  it("asks for samples once a run has started", () => {
    expect(externalJobShowsSamples(runningJob)).toBe(true);
    expect(externalJobShowsSamples({ ...runningJob, status: "paused" })).toBe(true);
    expect(externalJobShowsSamples({ ...runningJob, status: "queued" })).toBe(false);
  });

  it("keys a run by its trainer, since ids repeat across trainers", () => {
    expect(externalJobKey(runningJob)).not.toBe(
      externalJobKey({ ...runningJob, provider: "fizgig" }),
    );
  });

  it("summarizes external trainer connectivity states", () => {
    expect(summarizeExternalTrainers([])).toEqual({
      connectivity: "unknown",
      reachable: [],
      unreachable: [],
    });
    expect(
      summarizeExternalTrainers([
        { provider: "ai_toolkit", available: true },
        { provider: "fizgig", available: true },
      ]),
    ).toEqual({
      connectivity: "all-reachable",
      reachable: ["ai_toolkit", "fizgig"],
      unreachable: [],
    });
    expect(
      summarizeExternalTrainers([
        { provider: "ai_toolkit", available: true },
        { provider: "fizgig", available: false },
      ]),
    ).toEqual({
      connectivity: "partial",
      reachable: ["ai_toolkit"],
      unreachable: ["fizgig"],
    });
    expect(
      summarizeExternalTrainers([
        { provider: "ai_toolkit", available: false },
        { provider: "fizgig", available: false },
      ]),
    ).toEqual({
      connectivity: "all-unreachable",
      reachable: [],
      unreachable: ["ai_toolkit", "fizgig"],
    });
  });

  it("formats readable trainer lists", () => {
    expect(formatExternalTrainerNames([])).toBe("");
    expect(formatExternalTrainerNames(["ai_toolkit"])).toBe("AI-Toolkit");
    expect(formatExternalTrainerNames(["ai_toolkit", "fizgig"])).toBe("AI-Toolkit and Fizgig");
  });
});
