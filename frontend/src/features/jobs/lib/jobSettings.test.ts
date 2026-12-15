import { describe, expect, it } from "vite-plus/test";
import { job } from "@/test/fixtures";
import { jobDialogSettings, jobSettingsSummary } from "./jobSettings";

const resizeSettings = {
  megapixels: 1,
  multiple: 16,
  mode: "larger",
  frame_rate: null,
  reset_size: false,
};

describe("jobSettingsSummary", () => {
  it("says what the job ran with, as its workflow step would", () => {
    const resize = job({ job_type: "resize", settings: resizeSettings });

    expect(jobSettingsSummary(resize)).toBe("1 MP · multiple of 16 · only larger");
  });

  it("says nothing for a job without settings, or with none worth naming", () => {
    expect(jobSettingsSummary(job({ job_type: "resize", settings: null }))).toBeNull();
    expect(jobSettingsSummary(job({ job_type: "strip_metadata", settings: {} }))).toBeNull();
  });

  it("leaves ComfyUI runs to their preset line", () => {
    const comfy = job({ job_type: "comfy_run", settings: { preset: "upscale", seed: 1 } });

    expect(jobSettingsSummary(comfy)).toBeNull();
  });
});

describe("jobDialogSettings", () => {
  it("hands the dialog the settings the job ran with", () => {
    expect(jobDialogSettings(job({ job_type: "resize", settings: resizeSettings }))).toEqual(
      resizeSettings,
    );
  });

  it("leaves the dialog to the folder's remembered settings otherwise", () => {
    expect(jobDialogSettings(job({ job_type: "resize", settings: null }))).toBeUndefined();
    expect(
      jobDialogSettings(job({ job_type: "comfy_run", settings: { preset: "upscale" } })),
    ).toBeUndefined();
    expect(jobDialogSettings(job({ job_type: "comfy_showcase", settings: {} }))).toBeUndefined();
  });
});
