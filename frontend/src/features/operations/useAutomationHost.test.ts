import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type * as AutomationPreferences from "@/entities/operation/automationPreferences";
import type { loadAutomationSettings } from "@/entities/operation/automationPreferences";
import { readRecentActionIds } from "@/entities/preferences/quickActionHistory";
import type { JobSheetProps } from "@/features/operations/sheet/JobSheet";
import type { StartJob } from "@/features/operations/useJobStartConfirmation";
import type * as Notifications from "@/shared/notifications/notifications";
import { useOverlayStore } from "@/shared/overlays/overlayStore";
import { mediaItem } from "@/test/fixtures";
import { installMockBackend } from "@/test/mockBackend";
import { renderHookWithQueryClient } from "@/test/queryClient";
import { useAutomationHost } from "./useAutomationHost";

vi.mock("@/shared/notifications/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof Notifications>()),
  useNotify: () => vi.fn<ReturnType<typeof Notifications.useNotify>>(),
}));

vi.mock("@/entities/operation/automationPreferences", async (importOriginal) => {
  const actual = await importOriginal<typeof AutomationPreferences>();
  return {
    ...actual,
    loadAutomationSettings: vi.fn<typeof loadAutomationSettings>(async (folderPath: string) =>
      actual.emptyAutomationSettings(folderPath),
    ),
  };
});

function currentJobSheet(): (Omit<JobSheetProps, "onClose"> & { onClose: () => void }) | null {
  const entry = useOverlayStore.getState().entries.find((item) => item.key === "job-sheet");
  if (!entry) return null;
  return {
    ...(entry.props as unknown as Omit<JobSheetProps, "onClose">),
    onClose: entry.close,
  };
}

function hasJobStartConfirm(): boolean {
  return useOverlayStore.getState().entries.some((item) => item.key === "job-start-confirm");
}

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

    const sheet = currentJobSheet();
    expect(sheet).not.toBeNull();
    expect(sheet?.initialJob).toBeNull();
    expect(sheet?.folderPath).toBe("C:\\Photos");
    expect(startJob).not.toHaveBeenCalled();
  });

  it("opens the job sheet before backing up captions", async () => {
    const { result, startJob } = setupHost();

    await act(async () => {
      result.current.actions.onRequestStart("backup_captions");
    });

    const sheet = currentJobSheet();
    expect(hasJobStartConfirm()).toBe(false);
    expect(sheet?.initialJob).toBe("backup_captions");
    expect(startJob).not.toHaveBeenCalled();

    await act(async () => {
      await sheet?.onStartJob("backup_captions", {}, undefined);
      sheet?.onClose();
    });

    expect(startJob).toHaveBeenCalledWith("backup_captions", "C:\\Photos", {}, undefined);
    expect(currentJobSheet()).toBeNull();
  });

  it("opens the job sheet before restoring captions", async () => {
    const { result, startJob } = setupHost();

    await act(async () => {
      result.current.actions.onRequestStart("restore_captions");
    });

    const sheet = currentJobSheet();
    expect(hasJobStartConfirm()).toBe(false);
    expect(sheet?.initialJob).toBe("restore_captions");
    expect(sheet?.folderPath).toBe("C:\\Photos");
    expect(startJob).not.toHaveBeenCalled();

    await act(async () => {
      await sheet?.onStartJob("restore_captions", {}, undefined);
      sheet?.onClose();
    });

    expect(startJob).toHaveBeenCalledWith("restore_captions", "C:\\Photos", {}, undefined);
    expect(currentJobSheet()).toBeNull();
  });

  it("does not restore captions when the sheet is dismissed", async () => {
    const { result, startJob } = setupHost();

    await act(async () => {
      result.current.actions.onRequestStart("restore_captions");
    });
    act(() => {
      currentJobSheet()?.onClose();
    });

    expect(currentJobSheet()).toBeNull();
    expect(startJob).not.toHaveBeenCalled();
  });

  it("does not open the sheet for restore when the folder has no backup", async () => {
    const { result, startJob } = setupHost({ hasCaptionBackup: false });

    await act(async () => {
      result.current.actions.onRequestStart("restore_captions");
    });

    expect(currentJobSheet()).toBeNull();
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

    expect(currentJobSheet()?.initialJob).toBe("backup_captions");
  });
});
