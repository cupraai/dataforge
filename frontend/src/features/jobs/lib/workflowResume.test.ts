import { describe, expect, it } from "vite-plus/test";
import { job } from "@/test/fixtures";
import type { Job } from "@/shared/types";
import { stoppedWorkflowSteps } from "./workflowResume";

function step(id: string, step: number, overrides: Partial<Job> = {}): Job {
  return job({
    id,
    job_type: "strip_metadata",
    status: "cancelled",
    settings: {},
    workflow_run: { id: "run", name: "Prep", step, steps: 3, on_failed_files: "stop" },
    ...overrides,
  });
}

const stopped = step("one", 1, { status: "failed", started_at: "2026-01-01T00:00:00Z" });

describe("stoppedWorkflowSteps", () => {
  it("lists the steps a failed step stopped", () => {
    const later = [step("two", 2), step("three", 3)];

    expect(stoppedWorkflowSteps(stopped, [stopped, ...later])).toEqual(later);
  });

  it("offers nothing once a later step has started", () => {
    const started = step("two", 2, { status: "completed", started_at: "2026-01-01T00:01:00Z" });

    expect(stoppedWorkflowSteps(stopped, [stopped, started, step("three", 3)])).toBeNull();
  });

  it("offers nothing once the step was tried again", () => {
    const retried = step("one-again", 1, { status: "queued" });

    expect(stoppedWorkflowSteps(stopped, [stopped, retried, step("two", 2)])).toBeNull();
  });

  it("offers nothing for a step that finished cleanly, runs, or has no settings", () => {
    const later = step("two", 2);

    expect(
      stoppedWorkflowSteps({ ...stopped, status: "completed", finished_cleanly: true }, [later]),
    ).toBeNull();
    expect(stoppedWorkflowSteps({ ...stopped, status: "running" }, [later])).toBeNull();
    expect(stoppedWorkflowSteps({ ...stopped, settings: null }, [later])).toBeNull();
  });

  it("offers nothing for the last step, which stops nothing", () => {
    const last = step("three", 3, { status: "failed" });

    expect(stoppedWorkflowSteps(last, [last])).toBeNull();
  });
});
