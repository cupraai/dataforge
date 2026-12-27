import { describe, expect, it } from "vite-plus/test";
import { externalJob, job } from "@/test/fixtures";
import { anvilBuddyWork } from "./anvilBuddyWork";

describe("anvilBuddyWork", () => {
  it("hammers for any run, and also writes while captions are made", () => {
    expect(anvilBuddyWork([job({ status: "queued" }), job({ status: "completed" })], [])).toEqual(
      [],
    );
    expect(anvilBuddyWork([job({ status: "running", job_type: "resize" })], [])).toEqual(["shift"]);
    expect(anvilBuddyWork([], [externalJob()])).toEqual(["shift"]);
    expect(anvilBuddyWork([job({ status: "running", job_type: "auto_caption" })], [])).toEqual([
      "shift",
      "scribe",
    ]);
  });
});
