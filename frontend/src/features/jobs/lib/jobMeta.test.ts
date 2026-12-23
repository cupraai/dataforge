import { describe, expect, it } from "vite-plus/test";
import { JOB_GROUPS, JOB_TYPES, jobStartBlock, type JobStartContext } from "./jobMeta";

const ready: JobStartContext = {
  hasFolder: true,
  starting: false,
  itemCount: 1,
  availability: {
    syspromptApplies: true,
    hasCaptionBackup: true,
    comfyRunPresetsAvailable: true,
    comfyShowcasePresetsAvailable: true,
  },
};

describe("jobStartBlock", () => {
  it.each([
    ["auto_caption", "syspromptApplies"],
    ["restore_captions", "hasCaptionBackup"],
    ["comfy_run", "comfyRunPresetsAvailable"],
  ] as const)("blocks only %s when %s is missing", (jobType, flag) => {
    const context = { ...ready, availability: { ...ready.availability, [flag]: false } };
    expect(JOB_TYPES.filter((type) => jobStartBlock(type, context).blocked)).toEqual([jobType]);
    expect(jobStartBlock(jobType, ready)).toEqual({ blocked: false, reason: null });
  });
});

describe("jobStartBlock scope", () => {
  it("lets generation start in an empty folder, which nothing else can run on", () => {
    const empty = { ...ready, itemCount: 0 };

    // Run ComfyUI workflow opens anyway; its dialog refuses a preset that edits files.
    expect(JOB_TYPES.filter((type) => !jobStartBlock(type, empty).blocked)).toEqual([
      "comfy_run",
      "comfy_showcase",
    ]);
  });
});

describe("JOB_GROUPS", () => {
  it("lists every job once in menu order", () => {
    const grouped = JOB_GROUPS.flatMap((group) => group.types);

    // A job missing a section would vanish from the menu entirely.
    expect(grouped).toEqual(JOB_TYPES);
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  it("sorts jobs by what they change, each section in workflow order", () => {
    const byId = Object.fromEntries(JOB_GROUPS.map((group) => [group.id, group.types]));

    expect(byId.captions).toEqual([
      "auto_caption",
      "set_captions",
      "replace_captions",
      "edit_captions",
    ]);
    // Check jobs only write findings for the Review menu, never media or captions.
    expect(byId.check).toEqual([
      "check_caption_rules",
      "verify_captions",
      "find_duplicates",
      "check_quality",
    ]);
    expect(byId.media).toEqual(["auto_adjust", "resize", "trim_video", "split_video", "watermark"]);
    expect(byId.files).toEqual([
      "batch_rename",
      "strip_metadata",
      "backup_captions",
      "restore_captions",
    ]);
    expect(byId.integrations).toEqual(["comfy_run", "comfy_showcase"]);
  });
});
