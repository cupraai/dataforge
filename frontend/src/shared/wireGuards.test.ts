import { describe, expect, it } from "vite-plus/test";
import type { Job, RunProgressEvent } from "@/shared/types";
import { isServerEvent } from "@/shared/wireGuards";
import { externalJob, externalJobsListing, job } from "@/test/fixtures";

function jobProgressEvent(entry: Job = job()): RunProgressEvent {
  return {
    type: "run_progress",
    kind: "job",
    id: entry.id,
    operation: entry.job_type,
    revision: entry.revision,
    status: entry.status,
    folder: entry.folder,
    job: entry,
  };
}

/** Generated guards: a non-job `/api/events` frame must not reach setExternalJobs as undefined. */
describe("isServerEvent", () => {
  const jobEvent = jobProgressEvent();
  const externalEvent = { type: "external_jobs", ...externalJobsListing([externalJob()]) };
  const serviceStatusEvent = {
    type: "service_status",
    revision: 3,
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
  };

  it("accepts the frames the backend publishes", () => {
    expect(isServerEvent(jobEvent)).toBe(true);
    expect(isServerEvent(externalEvent)).toBe(true);
    expect(isServerEvent(serviceStatusEvent)).toBe(true);
    expect(isServerEvent({ type: "service_status", revision: 4, vision: null, comfy: null })).toBe(
      true,
    );
    expect(isServerEvent({ type: "jobs_removed", ids: ["job-1"], revision: 2 })).toBe(true);
    expect(isServerEvent({ type: "resync" })).toBe(true);
  });

  it("accepts a nullable field whether it is null or absent", () => {
    expect(isServerEvent(jobProgressEvent({ ...job(), error: null }))).toBe(true);
    const { error: _error, ...withoutError } = job();
    expect(isServerEvent(jobProgressEvent(withoutError))).toBe(true);
  });

  it.each([
    ["an unknown event type", { type: "banana" }],
    ["a legacy job event type", { type: "job", job: job() }],
    ["an unknown run_progress kind", { ...jobEvent, kind: "unknown" }],
    ["a missing required field", { ...jobEvent, job: { ...job(), id: undefined } }],
    ["an unknown job type", { ...jobEvent, job: { ...job(), job_type: "unknown_type" } }],
    ["a nested value of the wrong type", { ...jobEvent, job: 42 }],
    ["a wrongly typed nullable field", { ...jobEvent, job: { ...job(), error: 5 } }],
    ["a null where a number belongs", { ...jobEvent, job: { ...job(), total: null } }],
    ["a stats map holding a string", { ...jobEvent, job: { ...job(), stats: { done: "1" } } }],
    ["a non-array jobs list", { ...externalEvent, jobs: {} }],
    ["a malformed entry inside jobs", { ...externalEvent, jobs: [{ id: "a" }] }],
    [
      "a run from an unknown trainer",
      { ...externalEvent, jobs: [{ ...externalJob(), provider: "elsewhere" }] },
    ],
    ["a service_status frame without revision", { type: "service_status", comfy: null }],
    [
      "a service_status frame with malformed comfy payload",
      { type: "service_status", revision: 1, comfy: { available: "yes", base_url: "" } },
    ],
    ["null", null],
    ["an array", []],
  ])("rejects %s", (_label, frame) => {
    expect(isServerEvent(frame)).toBe(false);
  });
});
