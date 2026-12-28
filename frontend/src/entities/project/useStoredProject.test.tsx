import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ApiError } from "@/shared/api/http";
import {
  AUTOSAVE_DELAY_MS,
  useStoredProject,
  type SaveProject,
  type StoredProjectDocument,
} from "./useStoredProject";

/** Any kind of project: the hook knows nothing about what one holds. */
interface NoteProject {
  revision: number;
  name: string;
  width: number;
}

const saveMock = vi.fn<SaveProject<NoteProject>>();

function document(path: string | null = null): StoredProjectDocument<NoteProject> {
  return {
    path,
    folder: "C:\\media",
    project: { revision: path ? 3 : 0, name: "Edit", width: 64 },
  };
}

const openProject = (initial: StoredProjectDocument<NoteProject>) =>
  renderHook(() => useStoredProject(initial, saveMock));

describe("useStoredProject", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    saveMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes nothing until the first edit, then saves a new file and keeps its path", async () => {
    saveMock.mockResolvedValue({
      path: "C:\\media\\clip-edit.note-project.json",
      revision: 1,
    });
    const { result } = openProject(document());
    expect(result.current.saveState).toBe("new");
    expect(await result.current.flush()).toBe(true);
    expect(saveMock).not.toHaveBeenCalled();

    act(() => result.current.commit({ ...result.current.project, name: "Renamed" }));
    expect(result.current.saveState).toBe("unsaved");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });

    expect(saveMock).toHaveBeenCalledWith(
      "C:\\media",
      null,
      null,
      expect.objectContaining({ name: "Renamed" }),
    );
    expect(result.current.saveState).toBe("saved");
    expect(result.current.path).toBe("C:\\media\\clip-edit.note-project.json");

    act(() => result.current.commit({ ...result.current.project, name: "Again" }));
    await act(async () => {
      await result.current.flush();
    });
    expect(saveMock).toHaveBeenLastCalledWith(
      "C:\\media",
      "C:\\media\\clip-edit.note-project.json",
      1,
      expect.objectContaining({ name: "Again" }),
    );
  });

  it("reports a save that failed, and a flush says so", async () => {
    saveMock.mockRejectedValue(new ApiError(500, "Disk full"));
    const { result } = openProject(document("C:\\media\\a.note-project.json"));

    act(() => result.current.commit({ ...result.current.project, name: "Renamed" }));
    let saved = true;
    await act(async () => {
      saved = await result.current.flush();
    });

    expect(saved).toBe(false);
    expect(result.current.saveState).toBe("error");
    expect(result.current.saveError).toBe("Disk full");
  });

  it("stops saving over a newer revision and offers a copy instead", async () => {
    saveMock.mockRejectedValueOnce(new ApiError(409, "Saved from another window"));
    const { result } = openProject(document("C:\\media\\a.note-project.json"));

    act(() => result.current.commit({ ...result.current.project, name: "Mine" }));
    await act(async () => {
      await result.current.flush();
    });
    expect(result.current.saveState).toBe("conflict");

    act(() => result.current.commit({ ...result.current.project, name: "Mine again" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    expect(saveMock).toHaveBeenCalledTimes(1);

    saveMock.mockResolvedValueOnce({
      path: "C:\\media\\a-2.note-project.json",
      revision: 1,
    });
    await act(async () => {
      await result.current.saveAsCopy();
    });
    expect(saveMock).toHaveBeenLastCalledWith("C:\\media", null, null, expect.anything());
    expect(result.current.path).toBe("C:\\media\\a-2.note-project.json");
    expect(result.current.saveState).toBe("saved");
  });

  it("saves nothing for a preview alone, and a flush settles and saves an unfinished gesture", async () => {
    saveMock.mockResolvedValue({
      path: "C:\\media\\a.note-project.json",
      revision: 1,
    });
    const { result } = openProject(document());

    act(() => result.current.preview({ ...result.current.project, name: "Dragging" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    expect(saveMock).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.flush();
    });
    expect(saveMock).toHaveBeenCalledWith(
      "C:\\media",
      null,
      null,
      expect.objectContaining({ name: "Dragging" }),
    );
    act(() => result.current.undo());
    expect(result.current.project.name).toBe("Edit");
  });

  it("saves an amendment without making it an undo step", async () => {
    saveMock.mockResolvedValue({
      path: "C:\\media\\a.note-project.json",
      revision: 1,
    });
    const { result } = openProject(document());
    act(() => result.current.commit({ ...result.current.project, name: "Renamed" }));

    act(() => {
      result.current.amend((project) => ({ ...project, width: 1280 }));
    });
    await act(async () => {
      await result.current.flush();
    });
    expect(saveMock).toHaveBeenLastCalledWith(
      "C:\\media",
      null,
      null,
      expect.objectContaining({ name: "Renamed", width: 1280 }),
    );

    act(() => result.current.undo());
    expect(result.current.project).toMatchObject({ name: "Edit", width: 1280 });
    expect(result.current.canUndo).toBe(false);
  });

  it("ignores an in-flight save from the previous project after loading another", async () => {
    let resolveFirstSave!: (value: { path: string; revision: number }) => void;
    saveMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstSave = resolve;
        }),
    );

    const { result } = openProject(document("C:\\media\\first.note-project.json"));

    act(() => result.current.commit({ ...result.current.project, name: "Edited first" }));
    const pending = result.current.flush();
    // Let the chained save start its network request before switching projects.
    await act(async () => {
      await Promise.resolve();
    });

    act(() => result.current.load(document("C:\\media\\second.note-project.json")));
    expect(result.current.path).toBe("C:\\media\\second.note-project.json");

    await act(async () => {
      resolveFirstSave({
        path: "C:\\media\\first.note-project.json",
        revision: 99,
      });
      await pending;
    });

    expect(result.current.path).toBe("C:\\media\\second.note-project.json");
    expect(result.current.saveState).toBe("saved");

    saveMock.mockResolvedValueOnce({
      path: "C:\\media\\second.note-project.json",
      revision: 4,
    });
    act(() => result.current.commit({ ...result.current.project, name: "Edited second" }));
    await act(async () => {
      await result.current.flush();
    });

    expect(saveMock).toHaveBeenLastCalledWith(
      "C:\\media",
      "C:\\media\\second.note-project.json",
      3,
      expect.objectContaining({ name: "Edited second" }),
    );
  });

  it("skips saving on unmount after pending edits are discarded", async () => {
    saveMock.mockRejectedValue(new ApiError(500, "Disk full"));
    const { result, unmount } = openProject(document("C:\\media\\a.note-project.json"));

    act(() => result.current.commit({ ...result.current.project, name: "Unsaved" }));
    await act(async () => {
      await result.current.flush();
    });
    expect(saveMock).toHaveBeenCalledTimes(1);

    act(() => result.current.discard());
    unmount();

    expect(saveMock).toHaveBeenCalledTimes(1);
  });
});
