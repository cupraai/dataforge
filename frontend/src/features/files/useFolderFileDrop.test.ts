import { act, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, type DragEvent, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as api from "@/entities/folder/api/files";
import { OverlayHost } from "@/shared/overlays/OverlayHost";
import type { FileImportPreviewResponse } from "@/shared/types";
import { AppProviders } from "@/test/AppProviders";
import { installMockBackend } from "@/test/mockBackend";
import { useFolderFileDrop } from "./useFolderFileDrop";

const FOLDER_A = "/datasets/a";
const FOLDER_B = "/datasets/b";

function Wrapper({ children }: { children: ReactNode }) {
  return createElement(AppProviders, null, children, createElement(OverlayHost));
}

function dropOf(files: File[]): DragEvent {
  return {
    preventDefault: vi.fn<() => void>(),
    dataTransfer: { types: ["Files"], files, dropEffect: "copy" },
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

function renderDrop(folderPath: string, enabled = true) {
  return renderHook(
    ({ path, isEnabled }) =>
      useFolderFileDrop({
        folderPath: path,
        folderLabel: "Photos",
        enabled: isEnabled,
        onImported: () => {},
      }),
    { initialProps: { path: folderPath, isEnabled: enabled }, wrapper: Wrapper },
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
    view.rerender({ path: FOLDER_B, isEnabled: true });
    await act(async () => preview.resolve(conflictPreview(["photo.png"])));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(importFiles).not.toHaveBeenCalled();
  });

  it("closes an open overwrite prompt when the folder changes", async () => {
    vi.spyOn(api, "previewFileImport").mockResolvedValue(conflictPreview(["photo.png"]));
    const importFiles = vi.spyOn(api, "importFiles");
    const view = renderDrop(FOLDER_A);

    await act(async () => view.result.current.dropZone.onDrop(dropOf([photo()])));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    view.rerender({ path: FOLDER_B, isEnabled: true });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(importFiles).not.toHaveBeenCalled();
  });

  it("imports into the folder the prompt was raised for", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "previewFileImport").mockResolvedValue(conflictPreview(["photo.png"]));
    const importFiles = vi
      .spyOn(api, "importFiles")
      .mockResolvedValue({ copied: [], skipped: [], rejected: [] });
    const view = renderDrop(FOLDER_A);

    await act(async () => view.result.current.dropZone.onDrop(dropOf([photo()])));
    await user.click(screen.getByRole("button", { name: "Replace existing" }));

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
    const user = userEvent.setup();
    vi.spyOn(api, "previewFileImport").mockResolvedValue(conflictPreview(["photo.png"]));
    const pending = deferred<Awaited<ReturnType<typeof api.importFiles>>>();
    const importFiles = vi.spyOn(api, "importFiles").mockReturnValue(pending.promise);
    const view = renderDrop(FOLDER_A);

    await act(async () => view.result.current.dropZone.onDrop(dropOf([photo()])));
    const replaceButton = screen.getByRole("button", { name: "Replace existing" });
    await user.click(replaceButton);
    await user.click(replaceButton);
    await act(async () => pending.resolve({ copied: [], skipped: [], rejected: [] }));

    expect(importFiles).toHaveBeenCalledTimes(1);
  });

  it("prevents browser navigation when files are dropped while disabled or mid-preview", async () => {
    const preview = deferred<FileImportPreviewResponse>();
    const previewSpy = vi.spyOn(api, "previewFileImport").mockReturnValue(preview.promise);
    const view = renderDrop(FOLDER_A, false);

    const disabledOver = dropOf([photo()]);
    const disabledDrop = dropOf([photo()]);
    act(() => {
      view.result.current.dropZone.onDragOver(disabledOver);
      view.result.current.dropZone.onDrop(disabledDrop);
    });
    expect(disabledOver.preventDefault).toHaveBeenCalledTimes(1);
    expect(disabledOver.dataTransfer.dropEffect).toBe("none");
    expect(disabledDrop.preventDefault).toHaveBeenCalledTimes(1);
    expect(previewSpy).not.toHaveBeenCalled();

    view.rerender({ path: FOLDER_A, isEnabled: true });
    const firstDrop = dropOf([photo()]);
    const secondDrop = dropOf([photo()]);
    act(() => {
      view.result.current.dropZone.onDrop(firstDrop);
      view.result.current.dropZone.onDrop(secondDrop);
    });
    expect(secondDrop.preventDefault).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenCalledTimes(1);

    await act(async () => preview.resolve(newFilesPreview([])));
  });

  it("clears an active drag overlay when the folder changes or drop is disabled", () => {
    const view = renderDrop(FOLDER_A, true);

    act(() => view.result.current.dropZone.onDragEnter(dropOf([photo()])));
    expect(view.result.current.dropZone.active).toBe(true);

    view.rerender({ path: FOLDER_B, isEnabled: true });
    expect(view.result.current.dropZone.active).toBe(false);

    act(() => view.result.current.dropZone.onDragEnter(dropOf([photo()])));
    expect(view.result.current.dropZone.active).toBe(true);

    view.rerender({ path: FOLDER_B, isEnabled: false });
    expect(view.result.current.dropZone.active).toBe(false);
  });
});
