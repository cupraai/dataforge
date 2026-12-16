import { act, renderHook, screen } from "@testing-library/react";
import type { DragEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as api from "@/features/folder/api/files";
import type { FileImportPreviewResponse } from "@/shared/types";
import { AppProviders } from "@/test/AppProviders";
import { useFolderFileDrop } from "./useFolderFileDrop";
import { installMockBackend } from "@/test/mockBackend";

const FOLDER_A = "/datasets/a";
const FOLDER_B = "/datasets/b";

function dropOf(files: File[]): DragEvent {
  return {
    preventDefault: () => {},
    dataTransfer: { types: ["Files"], files, dropEffect: "none" },
  } as unknown as DragEvent;
}

function conflictPreview(names: string[]): FileImportPreviewResponse {
  return { importable: names, new_files: [], conflicts: names, rejected: [] };
}

function newFilesPreview(names: string[]): FileImportPreviewResponse {
  return { importable: names, new_files: names, conflicts: [], rejected: [] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function renderDrop(folderPath: string) {
  return renderHook(
    ({ path }) =>
      useFolderFileDrop({
        folderPath: path,
        folderLabel: "Photos",
        enabled: true,
        onImported: () => {},
      }),
    { initialProps: { path: folderPath }, wrapper: AppProviders },
  );
}

const photo = () => new File(["pixels"], "photo.png", { type: "image/png" });

beforeEach(() => {
  installMockBackend();
});

describe("useFolderFileDrop", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("drops a preview that resolves after the folder changed", async () => {
    const preview = deferred<FileImportPreviewResponse>();
    vi.spyOn(api, "previewFileImport").mockReturnValue(preview.promise);
    const importFiles = vi.spyOn(api, "importFiles");
    const view = renderDrop(FOLDER_A);

    act(() => view.result.current.dropZone.onDrop(dropOf([photo()])));
    view.rerender({ path: FOLDER_B });
    await act(async () => preview.resolve(conflictPreview(["photo.png"])));

    expect(view.result.current.overlay).toBeNull();
    expect(importFiles).not.toHaveBeenCalled();
  });

  it("closes an open overwrite prompt when the folder changes", async () => {
    vi.spyOn(api, "previewFileImport").mockResolvedValue(conflictPreview(["photo.png"]));
    const importFiles = vi.spyOn(api, "importFiles");
    const view = renderDrop(FOLDER_A);

    await act(async () => view.result.current.dropZone.onDrop(dropOf([photo()])));
    const prompt = view.result.current.overlay;
    expect(prompt).not.toBeNull();

    view.rerender({ path: FOLDER_B });
    expect(view.result.current.overlay).toBeNull();
    // A confirm still in flight from the closed prompt imports nothing.
    act(() => prompt?.onReplaceExisting());
    expect(importFiles).not.toHaveBeenCalled();
  });

  it("imports into the folder the prompt was raised for", async () => {
    vi.spyOn(api, "previewFileImport").mockResolvedValue(conflictPreview(["photo.png"]));
    const importFiles = vi
      .spyOn(api, "importFiles")
      .mockResolvedValue({ copied: [], skipped: [], rejected: [] });
    const view = renderDrop(FOLDER_A);

    await act(async () => view.result.current.dropZone.onDrop(dropOf([photo()])));
    await act(async () => view.result.current.overlay?.onReplaceExisting());

    expect(importFiles).toHaveBeenCalledTimes(1);
    expect(importFiles).toHaveBeenCalledWith(FOLDER_A, expect.any(Array), true);
  });

  it("reports an import that fails instead of dropping it silently", async () => {
    vi.spyOn(api, "previewFileImport").mockResolvedValue(newFilesPreview(["photo.png"]));
    vi.spyOn(api, "importFiles").mockRejectedValue(new Error("The disk is full."));
    const view = renderDrop(FOLDER_A);

    await act(async () => view.result.current.dropZone.onDrop(dropOf([photo()])));

    expect(
      await screen.findByText("Could not import the dropped files: The disk is full."),
    ).toBeInTheDocument();
  });

  it("reports a preview that fails", async () => {
    vi.spyOn(api, "previewFileImport").mockRejectedValue(new Error("The folder is gone."));
    const importFiles = vi.spyOn(api, "importFiles");
    const view = renderDrop(FOLDER_A);

    await act(async () => view.result.current.dropZone.onDrop(dropOf([photo()])));

    expect(
      await screen.findByText("Could not import the dropped files: The folder is gone."),
    ).toBeInTheDocument();
    expect(importFiles).not.toHaveBeenCalled();
  });

  it("sends one import when confirm is pressed twice", async () => {
    vi.spyOn(api, "previewFileImport").mockResolvedValue(conflictPreview(["photo.png"]));
    const pending = deferred<Awaited<ReturnType<typeof api.importFiles>>>();
    const importFiles = vi.spyOn(api, "importFiles").mockReturnValue(pending.promise);
    const view = renderDrop(FOLDER_A);

    await act(async () => view.result.current.dropZone.onDrop(dropOf([photo()])));
    const prompt = view.result.current.overlay;
    act(() => {
      prompt?.onReplaceExisting();
      prompt?.onReplaceExisting();
    });
    await act(async () => pending.resolve({ copied: [], skipped: [], rejected: [] }));

    expect(importFiles).toHaveBeenCalledTimes(1);
  });
});
