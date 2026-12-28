import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import * as api from "@/entities/project/api/videoProjects";
import type { saveVideoProject } from "@/entities/project/api/videoProjects";
import type { VideoProjectDocument } from "@/shared/types";
import { makeProject } from "@/test/videoProject";
import { useVideoProject } from "./useVideoProject";

vi.mock("@/entities/project/api/videoProjects", () => ({
  saveVideoProject: vi.fn<typeof saveVideoProject>(),
}));

const PATH = "C:\\media\\a.video-project.json";

function document(
  state: "ok" | "missing",
  project: Partial<VideoProjectDocument["project"]> = {},
): VideoProjectDocument {
  return {
    path: PATH,
    folder: "C:\\media",
    project: makeProject({ revision: 3, ...project }),
    sources: [{ source_id: "still", state, path: "C:\\media\\still.png" }],
  };
}

describe("useVideoProject", () => {
  it("saves as a video project and opens another one with its own files", async () => {
    const saveMock = vi.mocked(api.saveVideoProject);
    saveMock.mockResolvedValue({ path: PATH, revision: 4, updated_at: "" });
    const { result } = renderHook(() => useVideoProject(document("ok")));

    act(() => result.current.commit({ ...result.current.project, name: "Renamed" }));
    await act(async () => {
      await result.current.flush();
    });
    expect(saveMock).toHaveBeenCalledExactlyOnceWith(
      "C:\\media",
      PATH,
      3,
      expect.objectContaining({ name: "Renamed" }),
    );

    act(() => result.current.load(document("missing", { name: "Another" })));
    expect(result.current.project.name).toBe("Another");
    expect(result.current.sources).toEqual([expect.objectContaining({ state: "missing" })]);
    expect(result.current.saveState).toBe("saved");
  });
});
