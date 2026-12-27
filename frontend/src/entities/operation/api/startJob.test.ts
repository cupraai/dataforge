import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { JobType } from "@/shared/types";

const { postJsonMock } = vi.hoisted(() => ({
  postJsonMock: vi.fn<typeof postJson>(),
}));

vi.mock("@/shared/api/http", () => ({
  postJson: postJsonMock,
}));

import { startAutomationJob } from "./startJob";
import type { postJson } from "@/shared/api/http";

describe("automation API", () => {
  afterEach(() => {
    postJsonMock.mockReset();
  });

  it("routes every job type to its dashed endpoint", async () => {
    postJsonMock.mockResolvedValue({ id: "job-1", status: "queued" });

    const routes: Array<[JobType, string]> = [
      ["auto_caption", "auto-caption"],
      ["strip_metadata", "strip-metadata"],
      ["set_captions", "set-captions"],
      ["verify_captions", "verify-captions"],
      ["edit_captions", "edit-captions"],
      ["batch_rename", "batch-rename"],
      ["backup_captions", "backup-captions"],
      ["restore_captions", "restore-captions"],
      ["watermark", "watermark"],
      ["auto_adjust", "auto-adjust"],
      ["resize", "resize"],
      ["split_video", "split-video"],
      ["trim_video", "trim-video"],
    ];

    for (const [jobType, path] of routes) {
      await startAutomationJob(jobType, "C:\\Photos");
      expect(postJsonMock).toHaveBeenLastCalledWith(
        `/api/automation/${path}?path=C%3A%5CPhotos`,
        {},
      );
    }
  });

  it("passes the job body through", async () => {
    postJsonMock.mockResolvedValue({ id: "job-2", status: "queued" });

    await startAutomationJob("set_captions", "C:\\Photos", {
      caption: "Shared caption",
      overwrite: true,
    });

    expect(postJsonMock).toHaveBeenCalledWith("/api/automation/set-captions?path=C%3A%5CPhotos", {
      caption: "Shared caption",
      overwrite: true,
    });
  });

  it("includes selected paths when starting a scoped job", async () => {
    postJsonMock.mockResolvedValue({ id: "job-3", status: "queued" });

    await startAutomationJob("strip_metadata", "C:\\Photos", undefined, [
      "C:\\Photos\\one.png",
      "C:\\Photos\\two.png",
    ]);

    expect(postJsonMock).toHaveBeenCalledWith("/api/automation/strip-metadata?path=C%3A%5CPhotos", {
      paths: ["C:\\Photos\\one.png", "C:\\Photos\\two.png"],
    });
  });

  it("rejects a body field the job type does not accept", async () => {
    postJsonMock.mockResolvedValue({ id: "job-4", status: "queued" });

    // Job type selects the body shape; a camelCase slip must fail to compile.
    await startAutomationJob("batch_rename", "C:\\Photos", {
      // @ts-expect-error -- the wire field is start_number
      startNumber: 7,
    });
    await startAutomationJob("batch_rename", "C:\\Photos", {
      // @ts-expect-error -- overwrite belongs to set_captions
      overwrite: true,
    });

    // The guarantee is the compile error above; the bodies still go out verbatim.
    expect(postJsonMock).toHaveBeenCalledTimes(2);
    expect(postJsonMock).toHaveBeenLastCalledWith(
      "/api/automation/batch-rename?path=C%3A%5CPhotos",
      {
        overwrite: true,
      },
    );
  });
});
