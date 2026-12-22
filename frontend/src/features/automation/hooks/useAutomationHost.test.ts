import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { readRecentActionIds } from "@/features/quickAction/lib/quickActionHistory";
import { mediaItem } from "@/test/fixtures";
import { useAutomationHost } from "./useAutomationHost";

import type * as AutomationPreferences from "@/features/automation/preferences/automationPreferences";
import { renderHookWithQueryClient } from "@/test/queryClient";
import type { loadAutomationSettings } from "@/features/automation/preferences/automationPreferences";
import type { StartJob } from "@/features/jobs/hooks/useJobStartConfirmation";
import type * as Notifications from "@/shared/notifications/notifications";
import { installMockBackend } from "@/test/mockBackend";

vi.mock("@/shared/notifications/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof Notifications>()),
  useNotify: () => vi.fn<ReturnType<typeof Notifications.useNotify>>(),
}));

vi.mock("@/features/automation/preferences/automationPreferences", async (importOriginal) => {
  const actual = await importOriginal<typeof AutomationPreferences>();
  return {
    ...actual,
    loadAutomationSettings: vi.fn<typeof loadAutomationSettings>(async (folderPath: string) =>
      actual.emptyAutomationSettings(folderPath),
    ),
  };
});

function setupHost(
  options: {
    hasCaptionBackup?: boolean;
    comfyEditPresetsAvailable?: boolean;
  } = {},
) {
  const startJob = vi.fn<StartJob>().mockResolvedValue({ id: "job-1" });

  const automation = {
    getJobs: () => [],
    folderJob: null,
    queuedJobs: [],
    runWorkflow: vi.fn<() => Promise<null>>(),
    startingWorkflow: null,
    startingJobType: null,
    cancellingJob: false,
    cancelFolderJob: vi.fn<() => void>(),
    startJob,
  };

  const { result } = renderHookWithQueryClient(() =>
    useAutomationHost({
      folder: "C:\\Photos",
      breadcrumbs: [{ name: "Photos", path: "C:\\Photos" }],
      items: [mediaItem("sunset.png", "C:\\Photos")],
      syspromptApplies: false,
      hasCaptionBackup: options.hasCaptionBackup ?? true,
      comfyEditPresetsAvailable: options.comfyEditPresetsAvailable ?? false,
      comfyRunPresetsAvailable: false,
      comfyShowcasePresetsAvailable: false,
      getJobPaths: () => undefined,
      // The hook only reads the fields asserted here.
      automation: automation as never,
      onEditSysprompt: vi.fn<() => void>(),
      issueCount: 0,
      duplicateGroupCount: 0,
      qualityCount: 0,
      candidateCount: 0,
    }),
  );

  return { result, startJob };
}

afterEach(() => {
  localStorage.clear();
});

beforeEach(() => {
  installMockBackend();
});

describe("useAutomationHost", () => {
  it("opens the job sheet in picker mode when requested without a job type", async () => {
    const { result, startJob } = setupHost();

    await act(async () => {
      result.current.actions.onOpenJobSheet?.();
    });

    expect(result.current.jobSheet).not.toBeNull();
    expect(result.current.jobSheet?.initialJob).toBeNull();
    expect(result.current.jobSheet?.folderPath).toBe("C:\\Photos");
    expect(startJob).not.toHaveBeenCalled();
  });

  it("opens the job sheet before backing up captions", async () => {
    const { result, startJob } = setupHost();

    await act(async () => {
      result.current.actions.onRequestStart("backup_captions");
    });

    expect(result.current.jobStartConfirm.pending).toBeNull();
    expect(result.current.jobSheet?.initialJob).toBe("backup_captions");
    expect(startJob).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.jobSheet?.onStartJob("backup_captions", {}, undefined);
      result.current.jobSheet?.onClose();
    });

    expect(startJob).toHaveBeenCalledWith("backup_captions", "C:\\Photos", {}, undefined);
    expect(result.current.jobSheet).toBeNull();
  });

  it("opens the job sheet before restoring captions", async () => {
    const { result, startJob } = setupHost();

    await act(async () => {
      result.current.actions.onRequestStart("restore_captions");
    });

    expect(result.current.jobStartConfirm.pending).toBeNull();
    expect(result.current.jobSheet?.initialJob).toBe("restore_captions");
    expect(result.current.jobSheet?.folderPath).toBe("C:\\Photos");
    expect(startJob).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.jobSheet?.onStartJob("restore_captions", {}, undefined);
      result.current.jobSheet?.onClose();
    });

    expect(startJob).toHaveBeenCalledWith("restore_captions", "C:\\Photos", {}, undefined);
    expect(result.current.jobSheet).toBeNull();
  });

  it("does not restore captions when the sheet is dismissed", async () => {
    const { result, startJob } = setupHost();

    await act(async () => {
      result.current.actions.onRequestStart("restore_captions");
    });
    act(() => {
      result.current.jobSheet?.onClose();
    });

    expect(result.current.jobSheet).toBeNull();
    expect(startJob).not.toHaveBeenCalled();
  });

  it("does not open the sheet for restore when the folder has no backup", async () => {
    const { result, startJob } = setupHost({ hasCaptionBackup: false });

    await act(async () => {
      result.current.actions.onRequestStart("restore_captions");
    });

    expect(result.current.jobSheet).toBeNull();
    expect(startJob).not.toHaveBeenCalled();
  });

  it("records a started job so the empty palette can offer it again", async () => {
    const { result } = setupHost();

    await act(async () => {
      result.current.actions.onRequestStart("replace_captions");
    });

    expect(readRecentActionIds()).toEqual(["run:replace_captions"]);
  });

  it("does not record a job the folder cannot start", () => {
    const { result } = setupHost({ hasCaptionBackup: false });

    act(() => {
      result.current.actions.onRequestStart("restore_captions");
    });

    expect(readRecentActionIds()).toEqual([]);
  });

  it("still allows a backup when the folder has no backup yet", async () => {
    const { result } = setupHost({ hasCaptionBackup: false });

    await act(async () => {
      result.current.actions.onRequestStart("backup_captions");
    });

    expect(result.current.jobSheet?.initialJob).toBe("backup_captions");
  });
});
